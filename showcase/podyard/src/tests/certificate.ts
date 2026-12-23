import { generateKeyPairSync, sign, X509Certificate } from "node:crypto";

const VERSION_3 = Uint8Array.of(2);
const SERIAL_NUMBER = Uint8Array.of(1);
const ED25519 = Uint8Array.of(0x2b, 0x65, 0x70);
const COMMON_NAME = Uint8Array.of(0x55, 0x04, 0x03);
const SUBJECT_ALTERNATIVE_NAME = Uint8Array.of(0x55, 0x1d, 0x11);
const LOOPBACK = Uint8Array.of(127, 0, 0, 1);
const NO_UNUSED_BITS = Uint8Array.of(0);

const TAG = {
  integer: 0x02,
  bitString: 0x03,
  octetString: 0x04,
  objectIdentifier: 0x06,
  utf8String: 0x0c,
  utcTime: 0x17,
  sequence: 0x30,
  set: 0x31,
  version: 0xa0,
  extensions: 0xa3,
  ipAddress: 0x87,
} as const;

function der(tag: keyof typeof TAG, ...parts: readonly Uint8Array[]): Uint8Array {
  const content = Buffer.concat(parts);
  const size =
    content.length < 0x80
      ? Uint8Array.of(content.length)
      : Uint8Array.of(0x82, content.length >> 8, content.length & 0xff);
  return Buffer.concat([Uint8Array.of(TAG[tag]), size, content]);
}

function text(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

/** Makes a self-signed certificate for 127.0.0.1, in the form of RFC 5280, that is valid until 2049. */
export function selfSignedCertificate(): { readonly key: string; readonly cert: string } {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const algorithm = der("sequence", der("objectIdentifier", ED25519));
  const name = der(
    "sequence",
    der(
      "set",
      der(
        "sequence",
        der("objectIdentifier", COMMON_NAME),
        der("utf8String", text("podyard test")),
      ),
    ),
  );
  const validity = der(
    "sequence",
    der("utcTime", text("250101000000Z")),
    der("utcTime", text("491231235959Z")),
  );
  const addresses = der(
    "sequence",
    der("objectIdentifier", SUBJECT_ALTERNATIVE_NAME),
    der("octetString", der("sequence", der("ipAddress", LOOPBACK))),
  );
  const toSign = der(
    "sequence",
    der("version", der("integer", VERSION_3)),
    der("integer", SERIAL_NUMBER),
    algorithm,
    name,
    validity,
    name,
    publicKey.export({ type: "spki", format: "der" }),
    der("extensions", der("sequence", addresses)),
  );
  const signature = der("bitString", NO_UNUSED_BITS, sign(null, toSign, privateKey));
  const certificate = new X509Certificate(der("sequence", toSign, algorithm, signature));
  return {
    key: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    cert: certificate.toString(),
  };
}
