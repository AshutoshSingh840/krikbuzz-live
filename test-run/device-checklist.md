# Device acceptance record

Status: NOT RUN. Fill in actual results during the authorized hosted walkthrough; never prefill PASS from mocks.

Public URL:
Commit:
Browser / OS / device:
Reviewer:
Date:

## Screen reader and keyboard

- [ ] Navigate by keyboard only, including signup dialog, validation errors and closing the dialog.
- [ ] Confirm dialog heading, field labels and error text are spoken.
- [ ] Open profile, add/remove a photo and sign out. Confirm focus returns to the account button.
- [ ] Use arrow keys/Home/End across tabs. Confirm selected tab and panel are announced.
- [ ] Observe a boundary and wicket; confirm meaningful score announcements without flooding speech on every DOM update.
- [ ] Choose and lock a prediction, observe settlement and leaderboard.
- [ ] Read and send chat; confirm new messages and blocked/error feedback.
- [ ] Ask a supported and unsupported question; confirm loading, answer and error announcements.

## Microphone

- [ ] Allow microphone access; Ask final transcript submits once and produces a grounded answer.
- [ ] Chat dictation fills the draft without sending until explicitly submitted.
- [ ] Stop recognition; switch tabs; edit by typing. Confirm stale results cannot overwrite or submit.
- [ ] Reject microphone permission; verify useful error and working typed fallback.
- [ ] If a second fixture is available, switch during dictation and verify no late submission.

## Hosted push and offline

- [ ] Allow notifications and opt in to wicket alerts. Observe a real wicket alert while appropriate for browser support.
- [ ] Opt out, trigger another wicket and verify no further alert.
- [ ] Deny notifications; verify app remains usable and handles denial.
- [ ] Warm cached shell and snapshot, disconnect, reload and confirm the saved score is labelled offline.
- [ ] Reconnect after several balls; confirm ordered recovery with no duplicates.

Notes / defects / evidence:
