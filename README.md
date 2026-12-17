# Handoff-Check
A Jira app built with Atlassian Forge that flags conflicting requirements across linked issues.

## How it works

Open Handoff Check from a Jira issue and click **Recheck tickets**. The app reads the current issue and its linked issues, compares HTTP status codes for matching conditions, and flags disagreements.

For example, if a design ticket says an expired session should return HTTP 401 and a linked engineering ticket says HTTP 403, Handoff Check shows the mismatch so the team can resolve it.

## Built with
Atlassian Forge, Jira REST API, Forge UI Kit, and JavaScript.

## Hackathon submission
- [Watch the demo on YouTube](https://youtu.be/pxjK9zAzfaY)

- [View Handoff Check on Devpost](https://devpost.com/software/handoff-check-sk6dn1)
