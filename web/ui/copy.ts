import { toast } from "sonner";
import { act } from "../api";
import { copyText } from "../format";

/** Copies text and says how it went, since the clipboard is off over plain http or when it isn't allowed. */
export async function copy(text: string, done: string) {
  const ok = await copyText(text);
  if (ok) toast.success(done);
  else toast.error("Nothing was copied. Select the text and copy it yourself.");
  return ok;
}

/** Tells the server a link to the owner's page was copied. The copy has worked either way, so a failure stays quiet. */
export const linkShared = () => void act("mark_link_shared").catch(() => {});
