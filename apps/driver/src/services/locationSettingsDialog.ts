// The foreground location calls share one automatic dialog turn per JS session.
let turnTaken = false;

export function takeSettingsDialogTurn(): boolean {
  if (turnTaken) return false;
  turnTaken = true;
  return true;
}

export function settingsDialogRefused(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err &&
    err.code === 'ERR_LOCATION_SETTINGS_UNSATISFIED';
}

export function __resetSettingsDialogForTests(): void {
  turnTaken = false;
}
