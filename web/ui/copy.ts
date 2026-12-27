import { toast } from "sonner";
import { copyText } from "../format";

/** Copies text and says how it went, since the clipboard is off over plain http or when it isn't allowed. */
export async function copy(text: string, done: string) {
  const ok = await copyText(text);
  if (ok) toast.success(done);
  else toast.error("Nothing was copied. Select the text and copy it yourself.");
  return ok;
}
