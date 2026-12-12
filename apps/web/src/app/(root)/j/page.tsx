import type { Metadata } from 'next';
import { LocaleRedirect } from '@/shell/LocaleRedirect';

export const metadata: Metadata = { robots: { index: false, follow: false } };

/**
 * Where the QR code of a room leads ("/j/#t=…"): the remote, in the language of the phone.
 * The invitation is the part after "#", which the browser keeps to itself and hands on to the
 * remote page — it never reaches a server.
 */
export default function JoinEntryPage() {
  return <LocaleRedirect subPath="remote/" />;
}
