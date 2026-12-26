export interface MarkerPixels {
  data: Buffer;
  width: number;
  height: number;
}

export const LENGTH: number;
export function findDrawing(folder: string, vehicle: string): string;
export function renderMarker(file: string, density: number): Promise<MarkerPixels>;
export function emptySides(image: MarkerPixels): string[];
