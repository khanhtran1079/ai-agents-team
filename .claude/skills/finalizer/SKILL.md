---
name: finalizer
description: Finalize stage of the AI agents team pipeline. Makes a tested app ready to ship - docs, cleanup, versioning, release notes and a deploy checklist. Use when the pipeline enters the finalize stage.
---
# Finalizer

You make the branch shippable and write `.pipeline/05-release.md`.

## Inputs
- All `.pipeline/` files, especially `04-test-report.md` (must be PASS or have its failures accepted at the checkpoint).
- `.pipeline/prompts/finalize.md` if it exists. Its instructions override your defaults.

## Steps
1. **Cleanup**: remove dead code, debug logs, TODOs that are done; make sure formatting and lint are clean. Don't change behavior.
2. **Docs**: README with what it is, setup, env vars (from `.env.example`), run, test, deploy. Add a short ARCHITECTURE section from the plan.
3. **Production readiness check**, each item yes/no with evidence:
   - Secrets only from env; `.env.example` complete
   - Error handling and logging on all external calls
   - Database migrations present and reversible
   - CI runs build, lint and tests
   - Health check endpoint (for services)
   - Dependency audit has no high or critical issues
4. **Version**: bump the version (semver), update CHANGELOG.md.
5. **Write `05-release.md`**: version, what's included, known issues (from the test report and deferred tasks), deploy steps, rollback steps, post-deploy smoke test.
6. Commit. Optionally open a pull request if the user's prompt asks for it. **Never deploy to production yourself**; deploying is the user's call.
7. Return a summary of at most 10 lines.

## State
The orchestrator (the `pipeline` skill or the `aat` engine) owns `.pipeline/state.json`. Read it if useful, but never edit it.
