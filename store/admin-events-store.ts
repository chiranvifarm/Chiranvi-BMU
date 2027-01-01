import { useSyncExternalStore } from "react";
import { createClient } from "@/lib/supabase/client";

/*
  Farm events and their guests, saved in the Supabase tables "events" and "event_guests"
  (supabase/migrations/0068_events.sql). Used by the Chiranvi Panel's Events page.
  The database's rules decide who may read, add and change them (Roles & permissions → Events).
*/

export type GuestPaymentStatus = "Pending" | "Paid";

export type EventGuest = {
  id: string;
  name: string;
  phone: string; // 10 digits
  address: string;
  peopleCount: number;
  paymentStatus: GuestPaymentStatus;
};

export type FarmEvent = {
  id: string;
  name: string;
  guestLimit: number;
  startsAt: string; // ISO date and time
  place: string;
  price: number; // rupees
  activities: string[];
  hasFarmTour: boolean;
  hasFood: boolean;
  rules: string;
  guests: EventGuest[];
};

export type NewFarmEvent = Omit<FarmEvent, "id" | "guests">;
export type NewEventGuest = Omit<EventGuest, "id">;
// The rows as the database keeps them
type GuestRow = {
  id: string;
  name: string;
  phone: string;
  address: string;
  people_count: number;
  payment_status: GuestPaymentStatus;
  created_at: string;
};

type EventRow = {
  id: string;
  name: string;
  guest_limit: number;
  starts_at: string;
  place: string;
  price_paise: number;
  activities: string[];
  has_farm_tour: boolean;
  has_food: boolean;
  rules: string;
  event_guests: GuestRow[];
};

function toEvent(row: EventRow): FarmEvent {
  return {
    id: row.id,
    name: row.name,
    guestLimit: row.guest_limit,
    startsAt: row.starts_at,
    place: row.place,
    price: row.price_paise / 100,
    activities: row.activities,
    hasFarmTour: row.has_farm_tour,
    hasFood: row.has_food,
    rules: row.rules,
    // In the order they were added
    guests: [...row.event_guests]
      .sort((first, second) => first.created_at.localeCompare(second.created_at))
      .map((guest) => ({
        id: guest.id,
        name: guest.name,
        phone: guest.phone,
        address: guest.address,
        peopleCount: guest.people_count,
        paymentStatus: guest.payment_status,
      })),
  };
}
type EventsState = { status: "loading" | "ready" | "failed"; events: FarmEvent[] };

const LOADING: EventsState = { status: "loading", events: [] };
let state: EventsState = LOADING;
let isFollowing = false;
const listeners = new Set<() => void>();

function setState(next: EventsState) {
  state = next;
  listeners.forEach((onChange) => onChange());
}

async function loadEvents() {
  const supabase = createClient();
  const { data: sessionData } = await supabase.auth.getSession();
  if (!sessionData.session) {
    setState({ status: "ready", events: [] });
    return;
  }
  const { data, error } = await supabase
    .from("events")
    .select("*, event_guests(*)")
    .order("starts_at", { ascending: false });
  if (error) {
    console.error("Could not read the events:", error.message);
    // Keep showing what was already read
    setState({ status: "failed", events: state.events });
    return;
  }
  setState({ status: "ready", events: (data as EventRow[]).map(toEvent) });
}

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  if (!isFollowing) {
    isFollowing = true;
    void loadEvents();
    window.addEventListener("focus", () => void loadEvents());
    createClient().auth.onAuthStateChange((event) => {
      if (event === "SIGNED_IN" || event === "SIGNED_OUT") window.setTimeout(() => void loadEvents(), 0);
    });
  }
  return () => {
    listeners.delete(onChange);
  };
}

export function useFarmEvents() {
  return useSyncExternalStore(subscribe, () => state, () => LOADING);
}
// How many people are coming, counting everyone in each booking
export function countPeople(event: FarmEvent) {
  return event.guests.reduce((total, guest) => total + guest.peopleCount, 0);
}

export async function createFarmEvent(event: NewFarmEvent): Promise<string | null> {
  const { error } = await createClient().from("events").insert({
    name: event.name.trim(),
    guest_limit: event.guestLimit,
    starts_at: event.startsAt,
    place: event.place.trim(),
    price_paise: Math.round(event.price * 100),
    activities: event.activities,
    has_farm_tour: event.hasFarmTour,
    has_food: event.hasFood,
    rules: event.rules.trim(),
  });
  if (error) {
    console.error("The event was not saved:", error.message);
    return "Couldn't save the event. Please try again.";
  }
  await loadEvents();
  return null;
}

export async function addEventGuest(eventId: string, guest: NewEventGuest): Promise<string | null> {
  // Read again first: someone else may have just added guests
  await loadEvents();
  const event = state.events.find((existing) => existing.id === eventId);
  if (state.status === "failed" || !event) return "Couldn't check the guest list. Please try again.";
  const placesLeft = Math.max(0, event.guestLimit - countPeople(event));
  if (guest.peopleCount > placesLeft) return `Only ${placesLeft} places left for this event.`;

  const { error } = await createClient().from("event_guests").insert({
    event_id: eventId,
    name: guest.name.trim(),
    phone: guest.phone,
    address: guest.address.trim(),
    people_count: guest.peopleCount,
    payment_status: guest.paymentStatus,
  });
  if (error) {
    console.error("The guest was not saved:", error.message);
    return "Couldn't add the guest. Please try again.";
  }
  await loadEvents();
  return null;
}