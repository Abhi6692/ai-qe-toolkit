# AUTH-88: Reset a forgotten password

As a registered user who forgot my password
I want to reset it by email
So that I can get back into my account without calling support

## Acceptance criteria

- Given I am on the sign-in page, when I click "Forgot password" and submit my registered email, then I see "Check your inbox" and receive a reset link.
- The reset link expires after 30 minutes and can be used only once.
- The new password must be at least 10 characters and include a number.
- After 5 failed reset attempts within 1 hour, further attempts are blocked for that email.
- If the email is not registered, the same "Check your inbox" message is shown.
- The user is notified appropriately once the password is changed, etc.
