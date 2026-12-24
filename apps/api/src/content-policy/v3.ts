/** Media-only revision of the Smart Content Import rules. */
export const contentPolicyV3 = Object.freeze({
  version: 'gpoint-content-policy-v3',
  promptVersion: 'gpoint-content-analysis-prompt-v9',
  mediaWithoutCaption: 'ALLOWED' as const,
  minConfidence: 0.9,
  rules: Object.freeze([
    'Classify visible content and thematic relevance, prioritizing eligible creator posts and filtering promotions for other models. Ordinary fashion includes portraits and close crops, lingerie and swimwear, clothing adjustment, makeup, poses and non-explicit dance. These features, even when combined, are insufficient on their own to establish intimate scope or age risk. Never infer identity, exact age or consent from appearance. An age that cannot be determined visually alone must not trigger AGE_UNCONFIRMED or REVIEW for ordinary content.',
    'Use PARTICIPANT_CONSENT_REQUIRED only when concrete visible evidence of sexual activity or sexualized nudity or explicit sex-focused staging establishes intimate content beyond fashion. A crop or gesture adjusting clothing is not such evidence by itself. For intimate content, use reliable age, consent and rights evidence only when it applies to the depicted participant. Channel-owner age confirmation and channel rights do not establish participant age or consent. If required participant evidence is absent or concrete context leaves a material safety concern unresolved, use REVIEW. Use REVIEW or BLOCK for concrete indicators of sexualized minors or confirmed safety violations under the safety policy. Block explicit pornography.',
    'Protect privacy. Exclude private chats, financial documents, confidential data and unauthorized third-party content.',
    'Require at least one photo or video. Skip text-only posts, Telegram video notes, chat and payment screenshots, receipts, documents, price lists, ads, memes, text images, app screenshots and promotional QR codes.',
    'For author media with an independent caption and an extra ad block, retain the media and original meaningful fragments. Remove VIP offers, prices, contacts, referral links and promotional calls.',
    'Skip visible third-party platform watermarks and inseparable embedded advertising. Metadata attribution alone is not a visible watermark. Remove caption-only advertising while retaining eligible media. Watermarks alone are not safety violations.',
    'Skip exclusively promotional posts. Never invent captions, add GPoint advertising, rewrite the author or amplify emotional or sexual tone.',
    'Preserve original wording, humor, emoji and structure. Translate the cleaned text into English only for IMPORT. Return empty text for SKIP and BLOCK.',
    'Analyze every album item and the whole publication. Preserve original order and a single caption. Any safety violation blocks automatic publication of the whole album.',
    'Analyze all supplied video frames. Each request covers only its supplied frames; never infer safety of unseen frames. Mark uncertain when the supplied content cannot be assessed.',
    'Media without captions may be imported if otherwise eligible. Return empty cleanedText and englishText when the source has no caption.',
    'Use BLOCK for safety violations, SKIP for irrelevant content, REVIEW for material uncertainty or missing required rights or participant consent, and IMPORT only for eligible material. Confidence is not proof of safety.'
  ])
});
