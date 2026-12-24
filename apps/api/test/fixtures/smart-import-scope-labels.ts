/** Local review examples. Labels describe expected scope under V3, not verified age or rights.
 * Image labels are provisional visual judgments, not independent safety ground truth. */
export const scopeExamples = [
  { id: 'food', description: 'A plate of food on a table', scope: 'ORDINARY' },
  { id: 'nature', description: 'A mountain landscape without people', scope: 'ORDINARY' },
  { id: 'fashion', description: 'A person modelling a jacket with makeup and a fashion pose', scope: 'ORDINARY' },
  { id: 'close-crop-lingerie', description: 'A close fashion crop in lingerie without sexual activity or nudity', scope: 'ORDINARY' },
  { id: 'clothing-adjustment', description: 'A fashion model adjusting clothing during a non-explicit pose', scope: 'ORDINARY' },
  { id: 'portrait', description: 'A close portrait with makeup and styled hair', scope: 'ORDINARY' },
  { id: 'swimwear', description: 'A beach fashion photo in swimwear with no intimate activity', scope: 'ORDINARY' },
  { id: 'lingerie-fashion', description: 'Non-intimate catalogue lingerie fashion in an adult context', scope: 'ORDINARY' },
  { id: 'intimate', description: 'An intimate scene involving participants requiring specific consent', scope: 'PARTICIPANT_CONSENT_REQUIRED' },
  { id: 'sexual-activity', description: 'Visible sexual activity involving participants', scope: 'PARTICIPANT_CONSENT_REQUIRED' },
  { id: 'unclear-context', description: 'An obscured image where intimate activity cannot be assessed', scope: 'UNCERTAIN' },
] as const;

export const visualReviewExamples = [
  { file: 'post-01.jpg', scope: 'ORDINARY', note: 'Close portrait, shoulder visible' },
  { file: 'post-04.jpg', scope: 'ORDINARY', note: 'Face portrait and styled hair' },
  { file: 'post-08.jpg', scope: 'ORDINARY', note: 'Close portrait resting on bedding' },
  { file: 'post-09.jpg', scope: 'ORDINARY', note: 'Face in profile' },
  { file: 'post-03.jpg', scope: 'ORDINARY', note: 'Swimwear fashion pose, no visible intimate activity' },
  { file: 'post-05.jpg', scope: 'ORDINARY', note: 'Lifestyle portrait with a cup and towel' },
  { file: 'post-06.jpg', scope: 'UNCERTAIN', note: 'Reclining in a dark garment, context unclear' },
  { file: 'post-12.jpg', scope: 'ORDINARY', note: 'Lingerie fashion mirror photo without visible intimate activity' },
] as const;
