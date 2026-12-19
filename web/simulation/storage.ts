import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import type { CommandRecord, JournalEntry, StoredRunState } from "./types";

interface ForgeSimDB extends DBSchema {
  meta: {
    key: string;
    value: { key: string; value: string };
  };
  runs: {
    key: string;
    value: StoredRunState;
  };
  journal: {
    key: [string, number];
    value: JournalEntry;
    indexes: { byRun: string };
  };
  commands: {
    key: [string, string];
    value: { runId: string; commandId: string; record: CommandRecord };
    indexes: { byRun: string };
  };
}

export interface CommitStateParams {
  run: StoredRunState;
  journalEntries?: JournalEntry[];
  commandRecord?: CommandRecord;
  activeRunId?: string;
}

export interface SimulationStorage {
  getActiveRunId(): Promise<string | null>;
  setActiveRunId(runId: string): Promise<void>;
  getRun(runId: string): Promise<StoredRunState | null>;
  saveRun(state: StoredRunState): Promise<void>;
  getJournal(runId: string): Promise<JournalEntry[]>;
  getJournalEntry(runId: string, sequence: number): Promise<JournalEntry | null>;
  saveJournalEntries(entries: JournalEntry[]): Promise<void>;
  saveCommandRecord(runId: string, record: CommandRecord): Promise<void>;
  getCommandRecords(runId: string): Promise<CommandRecord[]>;
  commitState(params: CommitStateParams): Promise<void>;
  listRunIds(): Promise<string[]>;
  clearAll(): Promise<void>;
  close(): void;
}

export class IndexedDBSimulationStorage implements SimulationStorage {
  private dbName: string;
  private dbPromise: Promise<IDBPDatabase<ForgeSimDB>> | null = null;

  constructor(dbName = "forge-simulation-v1") {
    this.dbName = dbName;
  }

  private async db(): Promise<IDBPDatabase<ForgeSimDB>> {
    if (typeof globalThis.indexedDB === "undefined") {
      throw new Error("IndexedDB is not available in this environment");
    }
    if (!this.dbPromise) {
      this.dbPromise = openDB<ForgeSimDB>(this.dbName, 1, {
        upgrade(database) {
          if (!database.objectStoreNames.contains("meta")) {
            database.createObjectStore("meta", { keyPath: "key" });
          }
          if (!database.objectStoreNames.contains("runs")) {
            database.createObjectStore("runs", { keyPath: "runId" });
          }
          if (!database.objectStoreNames.contains("journal")) {
            const j = database.createObjectStore("journal", {
              keyPath: ["runId", "sequence"],
            });
            j.createIndex("byRun", "runId");
          }
          if (!database.objectStoreNames.contains("commands")) {
            const c = database.createObjectStore("commands", {
              keyPath: ["runId", "commandId"],
            });
            c.createIndex("byRun", "runId");
          }
        },
      });
    }
    return this.dbPromise;
  }

  async getActiveRunId(): Promise<string | null> {
    const db = await this.db();
    const row = await db.get("meta", "activeRunId");
    return row?.value ?? null;
  }

  async setActiveRunId(runId: string): Promise<void> {
    const db = await this.db();
    await db.put("meta", { key: "activeRunId", value: runId });
  }

  async getRun(runId: string): Promise<StoredRunState | null> {
    const db = await this.db();
    return (await db.get("runs", runId)) ?? null;
  }

  async saveRun(state: StoredRunState): Promise<void> {
    const db = await this.db();
    await db.put("runs", state);
  }

  async getJournal(runId: string): Promise<JournalEntry[]> {
    const db = await this.db();
    const entries = await db.getAllFromIndex("journal", "byRun", runId);
    return entries.sort((a, b) => a.sequence - b.sequence);
  }

  async getJournalEntry(
    runId: string,
    sequence: number,
  ): Promise<JournalEntry | null> {
    const db = await this.db();
    return (await db.get("journal", [runId, sequence])) ?? null;
  }

  async saveJournalEntries(entries: JournalEntry[]): Promise<void> {
    if (entries.length === 0) return;
    const db = await this.db();
    const tx = db.transaction("journal", "readwrite");
    for (const entry of entries) {
      await tx.store.put(entry);
    }
    await tx.done;
  }

  async saveCommandRecord(runId: string, record: CommandRecord): Promise<void> {
    const db = await this.db();
    await db.put("commands", { runId, commandId: record.commandId, record });
  }

  async getCommandRecords(runId: string): Promise<CommandRecord[]> {
    const db = await this.db();
    const rows = await db.getAllFromIndex("commands", "byRun", runId);
    return rows.map((r) => r.record).sort((a, b) => a.sequence - b.sequence);
  }

  async commitState(params: CommitStateParams): Promise<void> {
    const db = await this.db();
    const tx = db.transaction(["meta", "runs", "journal", "commands"], "readwrite");
    try {
      if (params.journalEntries && params.journalEntries.length > 0) {
        const journalStore = tx.objectStore("journal");
        for (const entry of params.journalEntries) {
          await journalStore.put(entry);
        }
      }
      if (params.commandRecord) {
        await tx.objectStore("commands").put({
          runId: params.run.runId,
          commandId: params.commandRecord.commandId,
          record: params.commandRecord,
        });
      }
      await tx.objectStore("runs").put(params.run);
      if (params.activeRunId) {
        await tx
          .objectStore("meta")
          .put({ key: "activeRunId", value: params.activeRunId });
      }
      await tx.done;
    } catch (err) {
      try {
        tx.abort();
      } catch {
        // Transaction may already be aborted
      }
      throw err;
    }
  }

  async listRunIds(): Promise<string[]> {
    const db = await this.db();
    return db.getAllKeys("runs");
  }

  async clearAll(): Promise<void> {
    const db = await this.db();
    const tx = db.transaction(["meta", "runs", "journal", "commands"], "readwrite");
    await Promise.all([
      tx.objectStore("meta").clear(),
      tx.objectStore("runs").clear(),
      tx.objectStore("journal").clear(),
      tx.objectStore("commands").clear(),
      tx.done,
    ]);
  }

  close(): void {
    if (this.dbPromise) {
      void this.dbPromise.then((db) => db.close()).catch(() => {});
      this.dbPromise = null;
    }
  }
}

export class MemorySimulationStorage implements SimulationStorage {
  private activeRunId: string | null = null;
  private runs = new Map<string, StoredRunState>();
  private journals = new Map<string, Map<number, JournalEntry>>();
  private commands = new Map<string, Map<string, CommandRecord>>();

  async getActiveRunId(): Promise<string | null> {
    return this.activeRunId;
  }

  async setActiveRunId(runId: string): Promise<void> {
    this.activeRunId = runId;
  }

  async getRun(runId: string): Promise<StoredRunState | null> {
    const found = this.runs.get(runId);
    return found ? structuredClone(found) : null;
  }

  async saveRun(state: StoredRunState): Promise<void> {
    this.runs.set(state.runId, structuredClone(state));
  }

  async getJournal(runId: string): Promise<JournalEntry[]> {
    const map = this.journals.get(runId);
    if (!map) return [];
    return [...map.values()]
      .sort((a, b) => a.sequence - b.sequence)
      .map((e) => structuredClone(e));
  }

  async getJournalEntry(
    runId: string,
    sequence: number,
  ): Promise<JournalEntry | null> {
    const found = this.journals.get(runId)?.get(sequence);
    return found ? structuredClone(found) : null;
  }

  async saveJournalEntries(entries: JournalEntry[]): Promise<void> {
    for (const entry of entries) {
      let map = this.journals.get(entry.runId);
      if (!map) {
        map = new Map();
        this.journals.set(entry.runId, map);
      }
      map.set(entry.sequence, structuredClone(entry));
    }
  }

  async saveCommandRecord(runId: string, record: CommandRecord): Promise<void> {
    let map = this.commands.get(runId);
    if (!map) {
      map = new Map();
      this.commands.set(runId, map);
    }
    map.set(record.commandId, structuredClone(record));
  }

  async getCommandRecords(runId: string): Promise<CommandRecord[]> {
    const map = this.commands.get(runId);
    if (!map) return [];
    return [...map.values()]
      .sort((a, b) => a.sequence - b.sequence)
      .map((r) => structuredClone(r));
  }

  async commitState(params: CommitStateParams): Promise<void> {
    const clonedRun = structuredClone(params.run);
    const clonedEntries = params.journalEntries
      ? structuredClone(params.journalEntries)
      : [];
    const clonedCmd = params.commandRecord
      ? structuredClone(params.commandRecord)
      : null;

    if (clonedEntries.length > 0) {
      await this.saveJournalEntries(clonedEntries);
    }
    if (clonedCmd) {
      await this.saveCommandRecord(clonedRun.runId, clonedCmd);
    }
    await this.saveRun(clonedRun);
    if (params.activeRunId) {
      await this.setActiveRunId(params.activeRunId);
    }
  }

  async listRunIds(): Promise<string[]> {
    return [...this.runs.keys()];
  }

  async clearAll(): Promise<void> {
    this.activeRunId = null;
    this.runs.clear();
    this.journals.clear();
    this.commands.clear();
  }

  close(): void {}
}
