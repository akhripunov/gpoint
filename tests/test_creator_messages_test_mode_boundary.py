import re
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SOURCE = (ROOT / "apps/api/src/creator-messages.ts").read_text()


def test_creator_messages_test_mode_requires_exactly_three_unique_database_user_ids():
    assert "GPOINT_CREATOR_MESSAGES_TEST_MODE" in SOURCE
    assert "GPOINT_CREATOR_MESSAGES_TEST_USER_IDS" in SOURCE
    assert re.search(r"CREATOR_MESSAGES_TEST_ACCOUNT_COUNT\s*=\s*3", SOURCE)
    assert re.search(r"function creatorMessagesTestAccount\(", SOURCE)
    assert "CREATOR_MESSAGES_TEST_USER_ID.test(id) || UUID.test(id)" in SOURCE
    assert "validCreatorMessagesTestId(userId) && creatorMessagesTestUserIds(env).includes(userId)" in SOURCE
    assert "new Set" in SOURCE


def test_test_mode_bypasses_only_publication_and_keeps_age_owner_mapping_and_read_only_guards():
    policy = SOURCE.split("private async policy(userId", 1)[1].split("private async ownedCreator", 1)[0]
    assert re.search(
        r"if\s*\(creatorMessagesTestAccount\(userId\)\)\s*\{\s*"
        r"const age = await loadGpointAgeAssurance\(prisma, userId\);\s*"
        r"if\s*\(!age\.eligible\).*?AGE_ASSURANCE_REQUIRED.*?return creatorMessagesTestUserIds\(\);",
        policy,
        flags=re.DOTALL,
    )
    assert "publishedCreatorPolicy(prisma)" in policy
    assert "creatorServiceNotice(userId)" in policy

    ownership = SOURCE.split("private async ownedCreator(userId", 1)[1].split("@Get('me/messages')", 1)[0]
    assert "where: { userId }" in ownership
    assert "owners: { some: { userId } }" in ownership

    controller = SOURCE.split("export class CreatorMessagesController", 1)[1]
    assert "userId_creatorId: { userId: subscriberId, creatorId: creator.id }" in controller
    assert "@Get('me/messages')" in controller
    assert "@Get('me/messages/:subscriberId/sessions')" in controller
    assert "@Post(" not in controller


def test_test_mode_scopes_subscriber_ids_before_eros_reads():
    assert "if (testUserIds) where.userId = { in: testUserIds };" in SOURCE
    for route in ["@Get('me/messages/:subscriberId/sessions')", "@Get('me/messages/:subscriberId/:sessionId')"]:
        body = SOURCE.split(route, 1)[1]
        assert body.index("!testUserIds.includes(subscriberId)") < body.index("prisma.erosRelationshipMapping.findUnique")
