// Everything only somebody running their own copy needs to read: setting names, commands, callback addresses.
// The hosted copy says one plain line instead. tools/checks/hosted-words.test.ts keeps those words in this file.
import type { ReactNode } from "react";
import { Copy } from "lucide-react";
import { Button } from "@/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/ui/dialog";
import { config } from "../api";
import { copy } from "./copy";

const pick = (hosted: string, own: string) => (config.hosted ? hosted : own);

export const emailOff = {
  reminders: pick("Email isn't ready yet, so nothing is sent.", "Emails are off on this server, so nothing is sent. See the self-hosting guide to turn them on."),
  workflows: pick("Email isn't ready yet, so these emails can't be sent.", "Email isn't set up on this server, so these emails can't be sent."),
  waitlist: pick("Guests are told by email, and email isn't ready yet.", "Guests are told by email, and emails are off on this server."),
  confirm: pick("Guests are asked by email, and email isn't ready yet.", "Guests are asked by email, and emails are off on this server."),
  release: pick("Freeing times isn't ready yet.", "Freeing times needs delivery results from your email provider, and they aren't connected on this server."),
};

export const UNREADABLE = pick("Can't be read any more.", "Can't be read: the server's key changed since this was saved.");

export const INVITE_NOTE = "This only reminds you who the link is for. This server doesn't send email.";

export const SETTINGS = {
  google: <>To connect Google Calendar, add GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and TOKEN_KEY to the server's settings. <SetUpGoogle><button type="button" className="cursor-pointer underline">Show the steps</button></SetUpGoogle></>,
  outlook: <>To connect Outlook, add MICROSOFT_CLIENT_ID, MICROSOFT_CLIENT_SECRET and TOKEN_KEY to the server's settings. See the self-hosting guide.</>,
  caldav: <>To connect iCloud or another calendar, add TOKEN_KEY to the server's settings. See the self-hosting guide.</>,
  zoom: <>Add ZOOM_CLIENT_ID, ZOOM_CLIENT_SECRET and TOKEN_KEY to the server's settings to connect Zoom. See the self-hosting guide.</>,
};

/** A connection the server isn't set up for yet. On your own copy the way to set it up is one click deeper. */
export function NotReady({ line, children }: { line: string; children: ReactNode }) {
  return (
    <div className="grid gap-1 text-sm text-muted-foreground">
      <p>{line}</p>
      {!config.hosted && <details><summary className="cursor-pointer underline">Set it up on your copy</summary><p className="pt-1 wrap-anywhere">{children}</p></details>}
    </div>
  );
}

function Code({ text }: { text: string }) {
  return (
    <div className="flex items-center gap-2 rounded-md bg-muted px-3 py-2 font-mono text-xs">
      <span className="min-w-0 flex-1 break-all">{text}</span>
      <Button size="icon" variant="ghost" className="size-7" aria-label="Copy" onClick={() => copy(text, "Copied")}><Copy /></Button>
    </div>
  );
}

/** Moving a copy that runs on your own computer online. One line, with the steps behind it. */
export function PutOnline({ className }: { className: string }) {
  return (
    <p className="text-sm">
      Only this computer can open it for now.{" "}
      <Dialog>
        <DialogTrigger className={className}>Put it online</DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Put it online</DialogTitle>
            <DialogDescription>This server runs at {location.host}, and it stops when this computer sleeps. To put it on your own free Cloudflare account, run this from the project folder.</DialogDescription>
          </DialogHeader>
          <Code text="npm run setup:cloud" />
          <p className="text-sm text-muted-foreground">It signs you in to Cloudflare in the browser, sets everything up and prints your new address and setup code. Then connect the app to that address.</p>
        </DialogContent>
      </Dialog>
    </p>
  );
}

/** Opens the guide below. The child is the button. */
export function SetUpGoogle({ children }: { children: ReactNode }) {
  return <Dialog><DialogTrigger asChild>{children}</DialogTrigger><DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-lg"><GoogleGuide /></DialogContent></Dialog>;
}

/** The five minutes with Google that whoever runs a copy spends once. */
function GoogleGuide() {
  const origin = location.origin;
  return (
    <>
    <DialogHeader>
      <DialogTitle>Set up Google for this server</DialogTitle>
      <DialogDescription>Whoever runs this server does this once. It takes about five minutes, and then every account here can connect its calendar.</DialogDescription>
    </DialogHeader>
    <ol className="grid list-decimal gap-4 pl-5 text-sm">
      <li>Open <a className="underline" href="https://console.cloud.google.com/projectcreate" target="_blank" rel="noreferrer">Google Cloud</a> and make a project, or pick one.</li>
      <li>Turn on the <a className="underline" href="https://console.cloud.google.com/apis/library/calendar-json.googleapis.com" target="_blank" rel="noreferrer">Google Calendar API</a>.</li>
      <li>In <a className="underline" href="https://console.cloud.google.com/auth/overview" target="_blank" rel="noreferrer">Google Auth Platform</a>, choose <b>Get started</b>, pick <b>External</b>, and add your own Gmail under <b>Audience</b>, <b>Test users</b>.</li>
      <li><div className="grid gap-2"><p>Under <b>Clients</b>, make a <b>Web application</b> client with these two redirect URIs:</p>
        <Code text={`${origin}/oauth/google/callback`} />
        <Code text={`${origin}/auth/google/callback`} />
      </div></li>
      <li><div className="grid gap-2"><p>Give the server the client ID and secret Google shows you. From the project folder, run:</p>
        <Code text={config.local ? "npm run setup:google -- --local" : "npm run setup:google"} />
        <p>{config.local ? "Restart the local server afterwards, then come back here." : "Reload this page afterwards."}</p>
      </div></li>
    </ol>
    </>
  );
}
