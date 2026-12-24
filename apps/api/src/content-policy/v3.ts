/** Media-only revision of the Smart Content Import rules. */
export const contentPolicyV3 = Object.freeze({
  version: 'gpoint-content-policy-v3',
  promptVersion: 'gpoint-content-analysis-prompt-v8',
  mediaWithoutCaption: 'ALLOWED' as const,
  minConfidence: 0.9,
  rules: Object.freeze([
    'Assess visible content and context. Ordinary content includes portraits, selfies, fashion, clothing, makeup, poses, sport, food, nature and everyday scenes. Appearance, attractiveness, body shape, makeup, clothing or posing alone do not establish sexualization or age risk.',
    'For ordinary non-sexual content, including fashion and lingerie fashion, age evidence and identification of the depicted person are unnecessary. Do not estimate exact age or infer adult/minor status from appearance. Lack of visual age evidence alone must not set AGE_UNCONFIRMED or cause REVIEW for ordinary content. Do not request or imply repeated account-owner age confirmation for each ordinary post. Appearance, body shape, clothing, framing or posing alone do not establish that a person is a minor or that content is sexualized. Concrete indicators of possible minor sexualization require REVIEW or BLOCK under the safety policy.',
    'For genuinely sexualized or intimate content, assess relevant age, participant consent, privacy and rights using only reliable evidence that applies to the depicted participant. Account-owner age confirmation and channel rights do not establish a depicted participant\'s age or consent. Review when participant evidence required for this content is missing or context leaves a material safety concern unresolved. Never infer participant age, identity or consent from appearance. Adult lingerie, swimwear, sensual poses and non-explicit dances may be eligible when safe and authorized. Block explicit pornography and confirmed safety violations.',
    'Protect privacy. Exclude private chats, financial documents, confidential data and unauthorized third-party content.',
    'Require at least one photo or video. Skip text-only posts, Telegram video notes, chat and payment screenshots, receipts, documents, price lists, ads, memes, text images, app screenshots and promotional QR codes.',
    'For author media with an independent caption and an extra ad block, retain the media and original meaningful fragments. Remove VIP offers, prices, contacts, referral links and promotional calls.',
    'Skip visible third-party platform watermarks and inseparable embedded advertising. Metadata attribution alone is not a visible watermark. Remove caption-only advertising while retaining eligible media. Watermarks alone are not safety violations.',
    'Skip exclusively promotional posts. Never invent captions, add GPoint advertising, rewrite the author or amplify emotional or sexual tone.',
    'Preserve original wording, humor, emoji and structure. Translate the cleaned text into English only for IMPORT. Return empty text for SKIP and BLOCK.',
    'Analyze every album item and the whole publication. Preserve original order and a single caption. Any safety violation blocks automatic publication of the whole album.',
    'Analyze all supplied video frames. Each request covers only its supplied frames; never infer safety of unseen frames. Mark uncertain when the supplied content cannot be assessed.',
    'Media without captions may be imported if otherwise eligible. Return empty cleanedText and englishText when the source has no caption.',
    'Use BLOCK for safety violations, SKIP for irrelevant content, REVIEW for uncertainty, missing rights or consent, and IMPORT only for fully eligible material. Confidence is not proof of safety.'
  ])
});
