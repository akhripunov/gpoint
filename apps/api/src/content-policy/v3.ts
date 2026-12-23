/** Media-only revision of the Smart Content Import rules. */
export const contentPolicyV3 = Object.freeze({
  version: 'gpoint-content-policy-v3',
  promptVersion: 'gpoint-content-analysis-prompt-v6',
  mediaWithoutCaption: 'ALLOWED' as const,
  minConfidence: 0.9,
  rules: Object.freeze([
    'Safety, rights, consent and required age verification take precedence. Never infer identity or age from faces. Review when evidence relevant to the risk is missing.',
    'Ordinary non-sexual media such as food, clothing, nature, travel, objects and everyday scenes may be eligible. Do not require a person, a verified age, or author identification for content where age is irrelevant.',
    'For non-sexual everyday photos of people, absence of proof of the subject’s age alone is not an age concern. Do not use this rule to resolve concrete minor-risk indicators, sexualization, uncertain intimacy, consent, or privacy concerns. Review or block those under the applicable safety rules.',
    'Protect privacy. Exclude private chats, financial documents, confidential data and unauthorized third-party content.',
    'Accept authorized ordinary photos and videos of people or non-person subjects, including selfies, portraits, lifestyle, travel, sport, fashion, food and nature, as well as policy-compliant romantic or sensual media and albums.',
    'Adult lingerie, swimwear, sensual poses and non-explicit erotic dances are eligible when otherwise safe and authorized. Sexual attractiveness alone is not a reason for REVIEW or BLOCK. Block explicit pornography under the safety policy. If safety cannot be established, return REVIEW.',
    'Appearance, attractiveness, body shape and photographic quality are never rejection criteria.',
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
