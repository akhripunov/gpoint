import { Controller, Get, Headers, Post, Query, UnauthorizedException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { resolveSession } from './session.js';
import { viewerPostVisibility, telegramMediaPost } from './telegram-publication-visibility.js';
import { creatorSearchHits, creatorSearchWhere } from './creator-search.js';
export { creatorSearchHits, creatorSearchWhere } from './creator-search.js';

const prisma = new PrismaClient();
type SearchHit = { id: string; type: 'creator' | 'post'; displayName?: string; slug?: string; telegramTitle?: string | null; telegramUsername?: string | null; telegramDescription?: string | null; caption?: string | null; creatorId?: string };

export class SearchService {
  private readonly enabled = process.env.SEARCH_ENABLED === 'true' && !!process.env.MEILISEARCH_URL;
  private async meili(index: string, q: string): Promise<SearchHit[]> {
    const response = await fetch(`${process.env.MEILISEARCH_URL!.replace(/\/$/, '')}/indexes/${index}/search`, { method: 'POST', headers: { 'content-type': 'application/json', ...(process.env.MEILISEARCH_MASTER_KEY ? { authorization: `Bearer ${process.env.MEILISEARCH_MASTER_KEY}` } : {}) }, body: JSON.stringify({ q, limit: 20 }) });
    if (!response.ok) throw new Error(`meilisearch ${response.status}`);
    return ((await response.json()) as { hits?: SearchHit[] }).hits ?? [];
  }
  private async waitTask(response: Response, base: string, headers: Record<string, string>) {
    if (!response.ok) throw new Error(`meilisearch task ${response.status}`);
    const taskUid = (await response.json() as { taskUid?: number }).taskUid;
    if (taskUid === undefined) return;
    for (let attempt = 0; attempt < 30; attempt++) { const task = await fetch(`${base}/tasks/${taskUid}`, { headers }); if (task.ok) { const state = (await task.json() as { status?: string }).status; if (state === 'succeeded') return; if (state === 'failed' || state === 'canceled') throw new Error(`meilisearch task ${state}`); } await new Promise(resolve => setTimeout(resolve, 100)); }
    throw new Error('meilisearch task timeout');
  }
  async search(q: string, authorization?: string) {
    const query = q.trim().slice(0, 100); if (!query) return { query: '', items: [], provider: this.enabled ? 'meilisearch' : 'postgres-fallback' };
    const [creatorRows, posts] = await Promise.all([
      prisma.creator.findMany({ where: creatorSearchWhere(query), take: 20, select: { id: true, displayName: true, slug: true, telegramChannel: { select: { status: true, title: true, username: true, description: true } } } }),
      this.enabled ? this.meili('posts', query).then(hits => this.visibleIndexHits(hits, authorization)).catch(() => this.postgresPostHits(query, authorization)) : this.postgresPostHits(query, authorization),
    ]);
    return { query, provider: this.enabled ? 'meilisearch' : 'postgres-fallback', items: [...creatorSearchHits(creatorRows), ...posts] };
  }
  private async visibleIndexHits(hits: SearchHit[], authorization?: string): Promise<SearchHit[]> {
    if (!hits.length) return [];
    // The search index may lag behind a publication-mode change or an unpublish.
    const posts = await prisma.post.findMany({ where: { id: { in: hits.map(h => h.id) }, status: 'PUBLISHED',
      creator: { profile: { status: 'APPROVED' } }, ...viewerPostVisibility(authorization) },
      select: { id: true, caption: true, creatorId: true } });
    const byId = new Map(posts.map(p => [p.id, p]));
    return hits.flatMap(hit => { const post = byId.get(hit.id); return post ? [{ ...post, type: 'post' as const }] : []; });
  }
  private async postgresPostHits(query: string, authorization?: string): Promise<SearchHit[]> {
    const posts = await prisma.post.findMany({ where: { status: 'PUBLISHED', creator: { profile: { status: 'APPROVED' } }, ...viewerPostVisibility(authorization), AND: [{ OR: [{ caption: { contains: query, mode: 'insensitive' } }, { sanitizedText: { contains: query, mode: 'insensitive' } }] }] }, take: 20, select: { id: true, caption: true, creatorId: true } });
    return posts.map(x => ({ ...x, type: 'post' as const }));
  }
  async reindex() {
    if (!this.enabled) throw new Error('Meilisearch is disabled');
    const base = process.env.MEILISEARCH_URL!.replace(/\/$/, ''); const headers = { 'content-type': 'application/json', authorization: `Bearer ${process.env.MEILISEARCH_MASTER_KEY ?? ''}` };
    const [creators, posts] = await Promise.all([
      prisma.creator.findMany({ where: { profile: { status: 'APPROVED' } }, select: { id: true, displayName: true, slug: true, profile: { select: { bio: true, tagsJson: true } }, telegramChannel: { select: { status: true, title: true, username: true, description: true } } } }),
      prisma.post.findMany({ where: { status: 'PUBLISHED', creator: { profile: { status: 'APPROVED' } }, ...telegramMediaPost }, select: { id: true, caption: true, sanitizedText: true, creatorId: true } }),
    ]);
    for (const [index, documents] of [['creators', creators.map(x => ({ id: x.id, displayName: x.displayName, slug: x.slug, bio: x.profile?.bio ?? '', tags: x.profile?.tagsJson ?? '[]', telegramTitle: x.telegramChannel?.status === 'CONNECTED' ? x.telegramChannel.title ?? '' : '', telegramUsername: x.telegramChannel?.status === 'CONNECTED' ? x.telegramChannel.username ?? '' : '', telegramDescription: x.telegramChannel?.status === 'CONNECTED' ? x.telegramChannel.description ?? '' : '' }))], ['posts', posts.map(x => ({ id: x.id, caption: x.caption ?? '', sanitizedText: x.sanitizedText ?? '', creatorId: x.creatorId }))] ] as const) {
      const create = await fetch(`${base}/indexes`, { method: 'POST', headers, body: JSON.stringify({ uid: index, primaryKey: 'id' }) }); if (!create.ok && create.status !== 400 && create.status !== 409) throw new Error(`meilisearch index ${create.status}`);
      const clear = await fetch(`${base}/indexes/${index}/documents`, { method: 'DELETE', headers }); await this.waitTask(clear, base, headers);
      const add = await fetch(`${base}/indexes/${index}/documents`, { method: 'POST', headers, body: JSON.stringify(documents) }); await this.waitTask(add, base, headers);
    }
    return { indexed: { creators: creators.length, posts: posts.length }, provider: 'meilisearch' };
  }
}

@Controller('search') export class SearchController { private readonly service = new SearchService(); @Get() search(@Query('q') q: string | undefined, @Headers() h: Record<string, string | undefined>) { return this.service.search(q ?? '', h.authorization); } @Post('reindex') async reindex(@Headers() h: Record<string, string | undefined>) { const uid = resolveSession(h.authorization?.replace(/^Bearer\s+/i, '')); if (!uid || !(await prisma.userRole.findUnique({ where: { userId_role: { userId: uid, role: 'ADMIN' } } }))) throw new UnauthorizedException('admin required'); return this.service.reindex(); } }
