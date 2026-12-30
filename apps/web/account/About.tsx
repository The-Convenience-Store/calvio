import { ExternalLink } from "lucide-react";
import { Button } from "@/ui/button";
import { config } from "../api";
import { SOURCE_URL } from "../../server/shared/source";
import { version } from "../../../package.json";

export function About() {
  return (
    <div className="grid max-w-xl gap-6">
        <div className="flex items-center gap-4">
          <img src="/app/favicon.svg" alt="" className="size-12" />
          <div className="grid gap-1">
            <h2 className="text-lg font-medium">{config.appName}</h2>
            <p className="text-muted-foreground">Let people book time with you. Version <span className="tabular-nums">{version}</span>.</p>
          </div>
        </div>
        <p>
          {config.appName} is free and open source under the GNU Affero General Public License v3.0. You can run your own copy with your own keys.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" asChild>
            <a href="https://www.gnu.org/licenses/agpl-3.0.html" target="_blank" rel="noreferrer">The licence<ExternalLink /></a>
          </Button>
          <Button variant="outline" asChild><a href={SOURCE_URL} target="_blank" rel="noreferrer">Source code<ExternalLink /></a></Button>
          <Button variant="outline" asChild><a href="/privacy" target="_blank">Privacy<ExternalLink /></a></Button>
          <Button variant="outline" asChild><a href="/terms" target="_blank">Terms<ExternalLink /></a></Button>
        </div>
    </div>
  );
}
