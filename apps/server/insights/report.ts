type Visits = { total: number; picked_time: number; booked: number; no_free_time: number | null };
export type Shown = Visits & { sources: { kind: string; name: string | null; visits: number; picked_time: number; booked: number }[] };
export type Report = {
  from: string; to: string; timezone: string; bookings: number;
  cancelled: { total: number; by_you: number; by_guests: number; unconfirmed: number };
  declined: number;
  no_shows: { total: number; meetings_over: number; percent: number | null };
  visits: Shown & { stopped_days: string[] };
  popular_times: { weekday: number; hour: number; meetings: number }[];
  event_types: { id: string; title: string; deleted: boolean; bookings: number; cancelled: number; no_shows: number; visits: Visits }[];
};
