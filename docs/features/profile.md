# Editing a personal profile

The profile tab and the web profile link to `/profile/edit`. These
screens edit the signed-in user's details. A driver's public page and
vehicle review have separate flows.

## Saving in stages

The passenger app trims the name and requires at least two characters.
An unchanged name and email leave the save action disabled. On both
mobile apps, confirming the crop starts the avatar upload immediately.
The photo can succeed independently of a later text edit.

The apps and web use `profileEmailSavePlan` to handle a changed address.
The profile update can clear an address. A new address goes through
`authService.addBackupEmail` and `add-email-with-verification`. A name
can already be saved if that second operation fails. The confirmation
link uses the token flow in 00568. Migration 00611 reserves verification
for the server. A displayed address alone cannot prove verification.

## Phone controls

The passenger app shows a read-only phone. Web can offer a separate
confirmation link when no number is available. The driver editor
normalizes a changed Cuban phone, requests a code on save and calls
`verifyPhoneLink` before continuing. Editing the number again resets
the code entry. No dedicated feature switch gates the editor.

For a local check, mock a canceled crop, an upload failure, an unchanged
form and a saved name followed by an email error. Use a simulated
verification response and check the read-only passenger field separately.
