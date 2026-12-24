
    SELECT c.id, c.slug, c."displayName", cp.bio, cp."avatarMediaId", cp."coverMediaId", tc.title AS "telegramTitle", tc.username AS "telegramUsername", tc.description AS "telegramDescription", MIN(v."priceStars") FILTER (WHERE v.status = 'ACTIVE') AS "vipPriceStars", cp."tagsJson",
      (COUNT(DISTINCT f."userId") * 4 + COUNT(DISTINCT e.id) FILTER (WHERE e."eventType" IN ('CREATOR_PROFILE_VIEW','POST_OPEN','REEL_START')) + COUNT(DISTINCT e.id) FILTER (WHERE e."eventType" IN ('REEL_COMPLETE','VIP_CTA_CLICK')) * 2) AS "globalScore",
      COUNT(DISTINCT ue.id) FILTER (WHERE ue."eventType" = 'FOLLOW_CREATOR') AS follows,
      COUNT(DISTINCT ue.id) FILTER (WHERE ue."eventType" IN ('CREATOR_IMPRESSION','POST_IMPRESSION','REEL_IMPRESSION')) AS impressions,
      COUNT(DISTINCT ue.id) FILTER (WHERE ue."eventType" IN ('CREATOR_PROFILE_VIEW','POST_OPEN','REEL_START','REEL_COMPLETE','VIP_CTA_CLICK')) AS opens,
      COALESCE(json_agg(json_build_object('eventType', ue."eventType", 'createdAt', ue."createdAt")) FILTER (WHERE ue.id IS NOT NULL), '[]') AS events
    FROM "Creator" c JOIN "CreatorProfile" cp ON cp."creatorId" = c.id AND cp.status = 'APPROVED'
    LEFT JOIN "TelegramChannel" tc ON tc."creatorId" = c.id AND tc.status = 'CONNECTED'
    LEFT JOIN "Follow" f ON f."creatorId" = c.id LEFT JOIN "ProductEvent" e ON e."creatorId" = c.id
    LEFT JOIN "ProductEvent" ue ON ue."userId" = $1 AND ue."creatorId" = c.id AND ue."createdAt" >= GREATEST(NOW() - INTERVAL '90 days', COALESCE((SELECT "personalizationResetAt" FROM "User" WHERE id = $1), TIMESTAMP 'epoch'))
    LEFT JOIN "VipOffer" v ON v."creatorId" = c.id
    GROUP BY c.id, c.slug, c."displayName", cp.bio, cp."avatarMediaId", cp."coverMediaId", tc.title, tc.username, tc.description, cp."tagsJson"
