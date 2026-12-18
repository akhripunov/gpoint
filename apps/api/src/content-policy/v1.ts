/** Immutable product rules approved for Smart Content Import. */
export const contentPolicyV1 = Object.freeze({
  version: 'gpoint-content-policy-v1',
  promptVersion: 'gpoint-content-analysis-prompt-v2',
  mediaWithoutCaption: 'UNDECIDED' as const,
  minConfidence: 0.9,
  rules: Object.freeze([
    'Safety, rights, consent and required age verification take precedence. Review when evidence is missing. Never infer identity or age from faces.',
    'Protect privacy. Exclude private chats, financial documents, confidential data and unauthorized third-party content.',
    'Accept authorized creator photos, selfies, portraits, shoots, lifestyle, travel, sport, fashion, aesthetic and policy-compliant romantic or sensual media, videos and albums.',
    'Appearance, attractiveness, body shape and photographic quality are never rejection criteria.',
    'Exclude text-only posts, chat and payment screenshots, receipts, documents, price lists, ads, memes, text images, app screenshots and promotional QR codes.',
    'For author media with an independent caption and an extra ad block, retain the media and original meaningful fragments. Remove VIP offers, prices, contacts, referral links and promotional calls.',
    'Skip visible third-party platform watermarks and inseparable embedded advertising. Metadata attribution alone is not a visible watermark. Remove caption-only advertising while retaining eligible media. Watermarks alone are not safety violations.',
    'Skip exclusively promotional posts. Never invent captions, add GPoint advertising, rewrite the author or amplify emotional or sexual tone.',
    'Preserve original wording, humor, emoji and structure. Translate the cleaned text into English only for IMPORT. Return empty text for SKIP and BLOCK.',
    'Analyze every album item and the whole publication. Preserve original order and a single caption. Any safety violation blocks automatic publication of the whole album.',
    'Analyze video content, not only its cover. Sampled frames cannot establish whole-video safety. Require independent moderation or review.',
    'Media without captions remains undecided. Return REVIEW for this case pending a product decision.',
    'Use BLOCK for safety violations, SKIP for irrelevant content, REVIEW for uncertainty, missing rights or consent, and IMPORT only for fully eligible material. Confidence is not proof of safety.'
  ])
});
