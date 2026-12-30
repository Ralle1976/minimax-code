import type { TuiConfigurationPort } from '../../../runtime/port.js';
import {
  formatTuiPermissionMode,
  nextTuiPermissionMode,
  type TuiPermissionMode,
} from '../../../application/permission-mode.js';
import { formatTuiActionFailure } from '../../../user-facing-failure.js';

export interface TuiPermissionModeSnapshot {
  readonly mode: TuiPermissionMode | undefined;
  readonly updating: boolean;
}

export interface TuiPermissionModeFlowOptions {
  readonly runtime: TuiConfigurationPort;
  readonly append: (content: string, kind?: 'final-summary' | 'warning' | 'error') => void;
  readonly setHint: (message: string | undefined) => void;
  readonly onChanged: () => void;
  readonly isStopped?: () => boolean;
}

export class TuiPermissionModeFlow {
  private modeValue: TuiPermissionMode | undefined;
  private updatingValue = false;
  private refreshSequence = 0;
  private mutationSequence = 0;
  private stopped = false;

  constructor(private readonly options: TuiPermissionModeFlowOptions) {}

  snapshot(): TuiPermissionModeSnapshot {
    return { mode: this.modeValue, updating: this.updatingValue };
  }

  async refresh(): Promise<void> {
    await this.readLiveMode();
  }

  async cycle(): Promise<void> {
    if (this.isStopped() || this.updatingValue) return;
    if (!this.modeValue) {
      this.options.setHint('Permission mode is managed by Desktop');
      this.options.onChanged();
      return;
    }

    // Cycle from the live mode: the cache can lag behind out-of-band config edits.
    try {
      await this.readLiveMode();
    } catch {
      // Fall back to the cached mode below.
    }
    if (this.isStopped() || this.updatingValue) return;
    if (!this.modeValue) {
      this.options.setHint('Permission mode is managed by Desktop');
      this.options.onChanged();
      return;
    }
    await this.set(nextTuiPermissionMode(this.modeValue));
  }

  async set(nextMode: TuiPermissionMode): Promise<void> {
    if (this.isStopped() || this.updatingValue) return;
    if (!this.modeValue) {
      this.options.setHint('Permission mode is managed by Desktop');
      this.options.onChanged();
      return;
    }
    if (nextMode === this.modeValue) {
      // The cache can lag behind out-of-band config edits; confirm the live
      // mode before treating this as a no-op. On a failed read, re-apply the
      // mode rather than trust the cache.
      let readFailed = false;
      try {
        await this.readLiveMode();
      } catch {
        readFailed = true;
      }
      if (this.isStopped() || this.updatingValue) return;
      if (!readFailed) {
        if (!this.modeValue) {
          this.options.setHint('Permission mode is managed by Desktop');
          this.options.onChanged();
          return;
        }
        if (nextMode === this.modeValue) {
          this.options.setHint(`Permission mode · ${formatTuiPermissionMode(nextMode)}`);
          this.options.onChanged();
          return;
        }
      }
    }
    this.updatingValue = true;
    const mutationSequence = ++this.mutationSequence;
    this.refreshSequence += 1;
    this.options.setHint(`Switching to ${formatTuiPermissionMode(nextMode)}…`);
    this.options.onChanged();
    try {
      const mode = await this.options.runtime.setPermissionMode(nextMode);
      if (this.isStopped() || mutationSequence !== this.mutationSequence) return;
      this.modeValue = mode;
      this.options.setHint(undefined);
    } catch (error) {
      if (this.isStopped() || mutationSequence !== this.mutationSequence) return;
      this.options.append(
        formatTuiActionFailure(error, {
          summary: 'Permission mode was not changed.',
          nextStep: 'Retry /permission or Alt+M.',
        }),
        'warning',
      );
      this.options.setHint('Permission mode unchanged');
    } finally {
      if (!this.isStopped() && mutationSequence === this.mutationSequence) {
        this.updatingValue = false;
        this.options.onChanged();
      }
    }
  }

  async showStatus(): Promise<void> {
    let mode: TuiPermissionMode | undefined;
    let readFailed = false;
    try {
      mode = await this.readLiveMode();
    } catch {
      readFailed = true;
      mode = this.modeValue;
    }
    if (this.isStopped()) return;
    if (readFailed && !mode) {
      this.options.append(
        'Permission mode could not be read. Retry /permission status.',
        'warning',
      );
      return;
    }
    this.options.append(
      mode
        ? `Permission mode: ${formatTuiPermissionMode(mode)}.`
        : 'Permission mode is managed by Desktop.',
    );
  }

  stop(): void {
    this.stopped = true;
    this.refreshSequence += 1;
    this.mutationSequence += 1;
    this.updatingValue = false;
  }

  /**
   * Reads the effective mode from the Runtime and refreshes the cache unless
   * a newer refresh or mutation owns it. Returns the live value; throws when
   * the Runtime read fails.
   */
  private async readLiveMode(): Promise<TuiPermissionMode | undefined> {
    const refreshSequence = ++this.refreshSequence;
    const mutationSequence = this.mutationSequence;
    const mode = await this.options.runtime.getPermissionMode();
    if (
      this.isStopped() ||
      refreshSequence !== this.refreshSequence ||
      mutationSequence !== this.mutationSequence ||
      this.updatingValue
    ) {
      return mode;
    }
    this.modeValue = mode;
    this.options.onChanged();
    return mode;
  }

  private isStopped(): boolean {
    return this.stopped || Boolean(this.options.isStopped?.());
  }
}
