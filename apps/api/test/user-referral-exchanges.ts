import { PrismaClient } from '@prisma/client';
import { recordCompletedExchange } from '../src/user-referral.js';
import { referralFlags } from '../src/user-referral-policy.js';
if (!referralFlags().rewards || !process.argv[2]) throw new Error('Disposable test environment required');
const db = new PrismaClient();
try {
  const now = new Date();
  for (let i=0;i<5;i++) await recordCompletedExchange(db, process.argv[2], 'test-message-'+i, 'test-response-'+i, now);
  for (let i=0;i<2;i++) await recordCompletedExchange(db, process.argv[2], 'test-return', 'test-return-response', new Date(now.getTime()+86400000));
} finally { await db.$disconnect(); }
