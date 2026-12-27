// The app Zapier runs. It only talks to /api/zapier on the owner's server, and nothing here books, moves or cancels.
import pkg from "./package.json" with { type: "json" };

const HOSTED = "https://calvio.theconveniencestore.ai";

/** The owner's server. Https only, so the key never travels in the open. */
const server = (bundle) => {
  const url = new URL(String(bundle.authData.server || HOSTED).trim());
  if (url.protocol !== "https:") throw new Error("Your server's address must start with https://");
  return url.origin;
};
const api = (path) => ({ url: `{{server}}/api/zapier${path}` });
const get = (path, params = {}) => async (z, bundle) => (await z.request({ ...api(path), params: typeof params === "function" ? params(bundle) : params })).data;

const sendKey = (request, z, bundle) => {
  request.url = request.url.replace("{{server}}", server(bundle));
  request.headers = { ...request.headers, Authorization: `Bearer ${bundle.authData.key}` };
  return request;
};
/** Says what went wrong in the server's own words. */
const explain = (response, z) => {
  if (response.status === 401) throw new z.errors.Error("That Zapier key doesn't work. Make a new one in Settings.", "AuthenticationError", 401);
  if (response.status >= 400) {
    let said;
    try { said = JSON.parse(response.content).error; } catch { /* not ours */ }
    throw new z.errors.Error(said || "Your server didn't answer as expected. Try again.", "RequestError", response.status);
  }
  return response;
};

const booking = (event) => ({
  id: `whd_${event}`, event, created_at: "2027-01-04T09:12:00.000Z",
  booking: {
    id: "bk_sample", status: event === "cancelled" ? "cancelled" : "confirmed", start: "2027-01-05T04:30:00.000Z", end: "2027-01-05T05:00:00.000Z",
    event_type: { id: "et_sample", slug: "intro", title: "Intro call" }, guest: { name: "Sam Lee", email: "sam@example.com", timezone: "Europe/London" },
    answers: [{ question: "What would you like to talk about?", answer: "Onboarding" }], location: { kind: "link", url: "https://meet.example.com/sample" }, meeting_url: "https://meet.example.com/sample",
    cancelled_by: event === "cancelled" ? "guest" : null, cancel_reason: null, created_at: "2027-01-04T09:12:00.000Z",
  },
});
const FIELDS = [
  { key: "booking__guest__name", label: "Guest name" }, { key: "booking__guest__email", label: "Guest email" }, { key: "booking__guest__timezone", label: "Guest timezone" },
  { key: "booking__start", label: "Starts", type: "datetime" }, { key: "booking__end", label: "Ends", type: "datetime" }, { key: "booking__event_type__title", label: "Event type" },
  { key: "booking__meeting_url", label: "Meeting link" }, { key: "booking__status", label: "Status" }, { key: "booking__cancel_reason", label: "Cancel reason" },
];

const trigger = (key, label, description, event) => ({
  key, noun: "Meeting", display: { label, description },
  operation: {
    type: "hook",
    performSubscribe: async (z, bundle) => (await z.request({ ...api("/hooks"), method: "POST", body: { url: bundle.targetUrl, event } })).data,
    performUnsubscribe: async (z, bundle) => (await z.request({ ...api(`/hooks/${encodeURIComponent(bundle.subscribeData.id)}`), method: "DELETE", skipThrowForStatus: true })).data ?? {},
    perform: (z, bundle) => [bundle.cleanedRequest],
    performList: get("/samples", { event }),
    sample: booking(event), outputFields: FIELDS,
  },
});
const EVENT_TYPE = { key: "event_type_id", label: "Event type", type: "string", required: true, dynamic: "event_types.id.title" };

export default {
  version: pkg.version,
  platformVersion: pkg.dependencies["zapier-platform-core"],
  authentication: {
    type: "custom",
    test: { ...api("/me") },
    connectionLabel: "{{name}}",
    fields: [
      { key: "server", label: "Server", type: "string", required: true, default: HOSTED, helpText: "Keep this unless you run your own server. Then enter its address." },
      { key: "key", label: "Zapier key", type: "password", required: true, helpText: "In your dashboard, open **Settings**, find **Zapier** and choose **Make a Zapier key**." },
    ],
  },
  beforeRequest: [sendKey],
  afterResponse: [explain],
  triggers: {
    meeting_booked: trigger("meeting_booked", "Meeting Booked", "Triggers when a meeting is booked, including one you approve.", "booked"),
    meeting_moved: trigger("meeting_moved", "Meeting Moved", "Triggers when a meeting moves to a new time.", "rescheduled"),
    meeting_cancelled: trigger("meeting_cancelled", "Meeting Cancelled", "Triggers when you or the guest cancel a meeting.", "cancelled"),
    // Fills the event type menus below. Nobody sees it as a trigger.
    event_types: { key: "event_types", noun: "Event Type", display: { label: "Event Types", description: "Lists your event types.", hidden: true }, operation: { perform: get("/event-types"), sample: { id: "et_sample", title: "Intro call", slug: "intro", minutes: 30 } } },
  },
  searches: {
    find_booking: {
      key: "find_booking", noun: "Booking", display: { label: "Find Booking", description: "Finds a guest's newest booking by their email." },
      operation: {
        inputFields: [{ key: "email", label: "Guest email", type: "string", required: true }],
        perform: get("/bookings", (b) => ({ email: b.inputData.email })), sample: { id: "bk_sample", booking: booking("booked").booking }, outputFields: FIELDS,
      },
    },
    find_open_times: {
      key: "find_open_times", noun: "Open Time", display: { label: "Find Open Time", description: "Finds the next open times for an event type." },
      operation: {
        inputFields: [EVENT_TYPE, { key: "from", label: "From", type: "datetime", helpText: "Leave empty to start now." }, { key: "days", label: "Days to look ahead", type: "integer", default: "7", helpText: "1 to 62." }],
        perform: get("/slots", (b) => ({ event_type_id: b.inputData.event_type_id, ...(b.inputData.from ? { from: b.inputData.from } : {}), days: b.inputData.days || 7 })),
        sample: { id: "2027-01-05T04:30:00.000Z", start: "2027-01-05T04:30:00.000Z" }, outputFields: [{ key: "start", label: "Starts", type: "datetime" }, { key: "places_left", label: "Places left", type: "integer" }],
      },
    },
  },
  creates: {
    single_use_link: {
      key: "single_use_link", noun: "Single-Use Link", display: { label: "Create Single-Use Link", description: "Makes a link that books an event type once, then stops working. It isn't sent to anyone." },
      operation: {
        inputFields: [EVENT_TYPE],
        perform: async (z, bundle) => (await z.request({ ...api("/single-use-links"), method: "POST", body: { event_type_id: bundle.inputData.event_type_id } })).data,
        sample: { id: "sample", url: "https://calvio.theconveniencestore.ai/once/sample", event_type_id: "et_sample" }, outputFields: [{ key: "url", label: "Link" }],
      },
    },
  },
};
