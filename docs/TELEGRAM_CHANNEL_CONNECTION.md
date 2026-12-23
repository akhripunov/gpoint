# Telegram channel connection

The Mini App opens Telegram's native `WebApp.requestChat` selector using a
`savePreparedKeyboardButton` request. The API binds the short-lived request to
the authenticated user and asks Telegram for channel posting permission.
Telegram sends the selection to the bot as a `chat_shared` service message.

The API verifies the channel and both the user's and bot's live permissions
before connecting it. The selected channel is saved before verification so
temporary failures can be retried. The Mini App checks the saved state and
opens the Creator Dashboard in the profile after confirmation. A pending
selection can be recovered after reopening the Mini App.

The native selector requires Telegram Bot API 9.6 support in the client.
Older clients show an update message. Telegram controls its native dialog and
may close the Mini App on some clients. Reopening GPoint resumes the check.

GPoint requests channel posting rights. Edit and delete rights are not
requested. Imported content and publication settings remain subject to the
existing import rules and moderation.
