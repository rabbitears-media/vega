// The browser Shaka expects, made of Vega's W3C media classes. It must run
// before the Shaka bundle loads, which reads navigator.userAgent to pick its
// Fire TV behavior. document.createElement answers the element in play.
import {
  HTMLMediaElement,
  MediaError,
  MediaSource,
  SourceBufferImpl,
  TextDecoder,
  TextTrackImpl,
  VTTCue,
  WebCrypto,
  decodingInfo,
  requestMediaKeySystemAccess,
  // eslint-disable-next-line @amazon-devices/kepler/sdl-package-version-check-imports
} from '@amazon-devices/react-native-w3cmedia';

type Loose = Record<string, any>;

const g = globalThis as unknown as Loose;
const noop = () => {};

/** The media element document.createElement answers, set before each load. */
export function setMediaElement(element: unknown) {
  g.gmedia = element;
}

g.window ??= g;
const w = g.window as Loose;
g.document = {
  createElement: () => g.gmedia,
  getElementsByTagName: () => g.gmedia,
  addEventListener: noop,
  removeEventListener: noop,
};
g.Element = class Element {
  constructor(public tagName: string) {}
};
g.Node = {TEXT_NODE: 3, CDATA_SECTION_NODE: 4};
w.TextDecoder = TextDecoder;
w.MediaSource = g.MediaSource = MediaSource;
w.SourceBuffer = g.SourceBuffer = SourceBufferImpl;
w.VTTCue = g.VTTCue = VTTCue;
w.TextTrack = g.TextTrack = TextTrackImpl;
w.MediaError = g.MediaError = MediaError;
g.HTMLMediaElement = HTMLMediaElement;
const proto = (HTMLMediaElement as unknown as {prototype: Loose}).prototype;
proto.getElementsByTagName ??= () => [];
g.navigator ??= {};
g.navigator.userAgent = 'AFTCA001';
g.navigator.requestMediaKeySystemAccess = requestMediaKeySystemAccess;
g.navigator.mediaCapabilities = {decodingInfo};
w.addEventListener = noop;
w.removeEventListener = noop;
w.crypto = WebCrypto;
w.fetch ??= g.fetch;
