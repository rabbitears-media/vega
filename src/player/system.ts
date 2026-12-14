// What the connected display reports, in the server's terms: the platform's
// own query, which already folds in the connected TV.
/* eslint-disable-next-line @amazon-devices/kepler/sdl-package-version-check-imports */
import {Display, DisplayController, HdrMode, HdrType} from '@amazon-devices/kepler-graphics';
import type {Schemas} from '@rabbit-ears/core';

type HdrFormat = Schemas['HdrFormat'];

const HDR: Partial<Record<HdrType, HdrFormat>> = {
  [HdrType.HDR10]: 'hdr10',
  [HdrType.HDR10_PLUS]: 'hdr10plus',
  [HdrType.HLG]: 'hlg',
  [HdrType.DOLBY_VISION]: 'dolby_vision',
};

/**
 * The HDR formats the display shows at its current resolution, none while the
 * user has HDR off. Another resolution's formats are usable only after a mode
 * change the app does not make. A display that is gone or fails answers SDR.
 */
export function displayHdr(): HdrFormat[] {
  try {
    if (
      !DisplayController.isPrimaryDisplayConnected() ||
      !Display.isHDRSupported() ||
      Display.getHdrMode() === HdrMode.DISABLED
    )
      return [];
    const formats = Display.getCurrentConfig().supportedHdrType.flatMap((t) => HDR[t] ?? []);
    return [...new Set(formats)];
  } catch {
    return [];
  }
}
