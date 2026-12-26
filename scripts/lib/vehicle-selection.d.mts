export interface SelectionFile {
  path: string;
  vehicle: string;
  size: number;
}

export const SELECTION_VEHICLES: string[];
export const SELECTION_FILES: SelectionFile[];
export function renderSelection(drawing: string, size: number): Promise<Buffer>;
export function distanceFromDrawing(file: string, drawing: string, size: number): Promise<number>;
