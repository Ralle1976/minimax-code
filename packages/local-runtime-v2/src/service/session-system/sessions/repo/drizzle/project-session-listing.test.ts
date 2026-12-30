import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { DatabaseClient } from '../../../../../infra/db/client.js';
import { initializeDatabase } from '../../../../../infra/db/initialize.js';
import { sessions as sessionRows } from '../../../../../infra/db/schema/sessions.js';
import type { SessionCreateInput } from '../contract.js';
import { createSessionRepository } from '../drizzle.js';

/**
 * What the sidebar reads. The `record_json` column of every v2 row holds the inert v1
 * placeholder (`agentName: '__local_runtime_v2__'`, `archived: true`, `visibility: 'hidden'`),
 * so a listing that consulted it would hide every Session. `archived` and `visibility` are
 * read from the columns alone.
 */
const SIDEBAR_FILTER = {
  archived: false,
  includeHidden: false,
  excludeInternalTreeSessions: true,
} as const;

const cleanup: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

async function fixture() {
  const dataDir = await mkdtemp(join(tmpdir(), 'project-session-listing-'));
  cleanup.push(() => rm(dataDir, { recursive: true, force: true }));
  const database = new DatabaseClient({ dataDir });
  cleanup.push(() => database.close());
  await initializeDatabase({ database, dataDir });
  return {
    db: database.db,
    sessions: createSessionRepository({ db: database.db, nowMs: () => 1 }),
  };
}

function conversation(
  sessionId: string,
  overrides: Partial<SessionCreateInput> = {},
): SessionCreateInput {
  return {
    sessionId,
    agentName: 'test-agent',
    workspaceDir: '/synthetic',
    runtime: 'pi-agent',
    sessionType: 'branch',
    sessionKind: 'conversation',
    projectId: 1,
    title: null,
    ...overrides,
  };
}

describe('project session listing', () => {
  it('lists a user-started conversation that has no title and no messages yet', async () => {
    const { sessions } = await fixture();
    await sessions.create(conversation('session-empty'));

    const page = await sessions.listProjectRootPage({
      projectId: 1,
      limit: 10,
      ...SIDEBAR_FILTER,
    });

    expect(page.sessions.map(({ sessionId }) => sessionId)).toEqual(['session-empty']);
  });

  it('reads archived and visibility from the columns, never from the inert record_json', async () => {
    const { db, sessions } = await fixture();
    await sessions.create(conversation('session-visible'));
    await sessions.create(conversation('session-archived', { archived: true }));
    await sessions.create(conversation('session-hidden', { visibility: 'hidden' }));

    const stored = db.select({ recordJson: sessionRows.recordJson }).from(sessionRows).all();
    expect(stored).toHaveLength(3);
    for (const { recordJson } of stored) {
      expect(JSON.parse(recordJson)).toMatchObject({
        agentName: '__local_runtime_v2__',
        archived: true,
        visibility: 'hidden',
      });
    }

    const page = await sessions.listProjectRootPage({
      projectId: 1,
      limit: 10,
      ...SIDEBAR_FILTER,
    });

    expect(page.sessions.map(({ sessionId }) => sessionId)).toEqual(['session-visible']);
  });
});
