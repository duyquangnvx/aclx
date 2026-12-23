const ID3_TAG = [0x49, 0x44, 0x33];
const FRAME_SYNC = 0xff;
const SYNC_AND_LAYER_BITS = 0xe6;
const SYNC_AND_LAYER_III = 0xe2;

/** Whether a file with these leading bytes is an MP3 file: it opens with an ID3v2 tag or an MPEG Layer III frame. */
export function isMp3(leading: Uint8Array): boolean {
  const [first, second = 0] = leading;
  const opensWithFrame =
    first === FRAME_SYNC && (second & SYNC_AND_LAYER_BITS) === SYNC_AND_LAYER_III;
  return opensWithFrame || ID3_TAG.every((byte, index) => leading[index] === byte);
}
