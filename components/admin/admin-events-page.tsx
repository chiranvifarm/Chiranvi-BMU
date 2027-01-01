"use client";

import { useState } from "react";
import {
  addEventGuest,
  countPeople,
  createFarmEvent,
  useFarmEvents,
  type FarmEvent,
  type GuestPaymentStatus,
} from "@/store/admin-events-store";
import { AdminFeatureGate } from "./admin-panel-layout";
import { AdminDialog, AdminDialogField, AdminPageTop, adminInputClassName, useAdminToast } from "./admin-shared";
import dashboardStyles from "./admin-dashboard.module.css";
import sharedStyles from "./admin-shared.module.css";
import styles from "./admin-events-page.module.css";

/*
  Events (/admin/events): farm events and the guests coming to them.
    list       one card per event; Create event opens the event form
    one event  clicking a card shows its details and guest list; Add guest opens the guest form
  Events and guests come from store/admin-events-store.ts (the database). Create event and Add guest only
  show when the person's role may Create on Events (AdminPageTop checks).
*/

const MAX_ACTIVITIES = 20;

// Event times are always farm (India) time, whatever the device is set to
const formatEventTime = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
const formatPrice = (price: number) => (price ? `₹${price.toLocaleString("en-IN")}` : "Free");
const digitsOnly = (text: string, maxLength: number) => text.replace(/\D/g, "").slice(0, maxLength);
// A pasted "+91 98765 43210" keeps its 10-digit number
const phoneDigits = (text: string) => {
  const digits = text.replace(/\D/g, "");
  return digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits.slice(0, 10);
};

export default function AdminEventsPage() {
  return (
    <AdminFeatureGate feature="events">
      <EventsPage />
    </AdminFeatureGate>
  );
}

function EventsPage() {
  const { status, events } = useFarmEvents();
  const [searchText, setSearchText] = useState("");
  // The event whose guest list is open (null: all the cards)
  const [openEventId, setOpenEventId] = useState<string | null>(null);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const { showToast, toast } = useAdminToast();

  const openEvent = events.find((event) => event.id === openEventId);
  const words = searchText.trim().toLowerCase();

  function showEvent(eventId: string | null) {
    setOpenEventId(eventId);
    setSearchText("");
  }

  if (openEvent) {
    return (
      <div className={dashboardStyles["admin-dashboard"]}>
        <button type="button" className={styles["admin-event-back-button"]} onClick={() => showEvent(null)}>
          ← All events
        </button>
        <AdminPageTop
          title={openEvent.name}
          description={`${formatEventTime(openEvent.startsAt)} · ${openEvent.place}`}
          searchText={searchText}
          onSearchTextChange={setSearchText}
          searchPlaceholder="Search guest or phone..."
          actionLabel="Add guest"
          onAction={() => setIsFormOpen(true)}
        />
        {status === "failed" && <LoadProblem />}
        <EventDetails event={openEvent} />
        <GuestList event={openEvent} words={words} />
        {isFormOpen && (
          <GuestForm
            eventId={openEvent.id}
            onClose={() => setIsFormOpen(false)}
            onSaved={(name) => {
              setIsFormOpen(false);
              showToast(`${name} added`);
            }}
          />
        )}
        {toast}
      </div>
    );
  }

  const shownEvents = events.filter((event) => !words || `${event.name} ${event.place}`.toLowerCase().includes(words));

  return (
    <div className={dashboardStyles["admin-dashboard"]}>
      <AdminPageTop
        title="Events"
        description="Farm events and the guests coming to them"
        searchText={searchText}
        onSearchTextChange={setSearchText}
        searchPlaceholder="Search event or place..."
        actionLabel="Create event"
        onAction={() => setIsFormOpen(true)}
      />
      {status === "failed" && <LoadProblem />}

      <ul className={styles["admin-event-grid"]}>
        {shownEvents.map((event) => (
          <li key={event.id} className={styles["admin-event-card"]}>
            {/* The button covers the whole card (::after), so a click anywhere opens the guest list */}
            <button type="button" className={styles["admin-event-card-name"]} onClick={() => showEvent(event.id)}>
              {event.name}
            </button>
            <p className={styles["admin-event-card-line"]}>{formatEventTime(event.startsAt)}</p>
            <p className={styles["admin-event-card-line"]}>{event.place}</p>
            <p className={styles["admin-event-card-numbers"]}>
              <span>
                {countPeople(event)} / {event.guestLimit} guests
              </span>
              <span>{formatPrice(event.price)}</span>
            </p>
          </li>
        ))}
      </ul>
      {status !== "failed" && shownEvents.length === 0 && (
        <p className={styles["admin-event-empty"]}>
          {status === "loading" ? "Loading events..." : words ? "No events match your search." : "No events yet."}
        </p>
      )}

      {isFormOpen && (
        <EventForm
          onClose={() => setIsFormOpen(false)}
          onSaved={(name) => {
            setIsFormOpen(false);
            showToast(`${name} created`);
          }}
        />
      )}
      {toast}
    </div>
  );
}

function LoadProblem() {
  return (
    <p className={styles["admin-event-problem"]} role="alert">
      Couldn&apos;t load the latest events. Check your internet and refresh the page.
    </p>
  );
}

// What was filled in on the event form
function EventDetails({ event }: { event: FarmEvent }) {
  const details = [
    { label: "Guests", value: `${countPeople(event)} / ${event.guestLimit}` },
    { label: "Price", value: formatPrice(event.price) },
    { label: "Farm tour", value: event.hasFarmTour ? "Yes" : "No" },
    { label: "Food included", value: event.hasFood ? "Yes" : "No" },
    { label: `Activities (${event.activities.length})`, value: event.activities.join(", ") || "None" },
    { label: "Rules / notice", value: event.rules || "None" },
  ];
  return (
    <dl className={`${dashboardStyles["admin-card"]} ${styles["admin-event-details"]}`}>
      {details.map((detail) => (
        <div key={detail.label}>
          <dt className={styles["admin-event-detail-label"]}>{detail.label}</dt>
          <dd className={styles["admin-event-detail-value"]}>{detail.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function GuestList({ event, words }: { event: FarmEvent; words: string }) {
  const guests = event.guests.filter((guest) => !words || `${guest.name} ${guest.phone}`.toLowerCase().includes(words));
  return (
    <section className={dashboardStyles["admin-card"]}>
      <h2 className={dashboardStyles["admin-card-title"]}>Guest list</h2>
      <div className={dashboardStyles["admin-table-scroll"]}>
        <table className={dashboardStyles["admin-orders-table"]}>
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Phone</th>
              <th scope="col">Address</th>
              <th scope="col">People</th>
              <th scope="col">Payment</th>
            </tr>
          </thead>
          <tbody>
            {guests.map((guest) => (
              <tr key={guest.id}>
                <td className={dashboardStyles["admin-orders-customer"]}>{guest.name}</td>
                <td>
                  <a href={`tel:+91${guest.phone}`} className={sharedStyles["admin-phone-link"]}>
                    {guest.phone}
                  </a>
                </td>
                <td className={styles["admin-event-guest-address"]}>{guest.address}</td>
                <td>{guest.peopleCount}</td>
                <td>
                  <span
                    className={`${dashboardStyles["admin-status"]} ${
                      dashboardStyles[guest.paymentStatus === "Paid" ? "admin-status-delivered" : "admin-status-pending"]
                    }`}
                  >
                    {guest.paymentStatus}
                  </span>
                </td>
              </tr>
            ))}
            {guests.length === 0 && (
              <tr>
                <td colSpan={5} className={dashboardStyles["admin-orders-empty"]}>
                  {words ? "No guests match your search." : "No guests yet."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// Saves once at a time and keeps the problem to show in the form
function useSaving() {
  const [isSaving, setIsSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  async function save(send: () => Promise<string | null>, onSaved: () => void) {
    if (isSaving) return;
    setIsSaving(true);
    setProblem(null);
    try {
      const answer = await send();
      if (answer) setProblem(answer);
      else onSaved();
    } catch {
      setProblem("Couldn't save. Check your internet and try again.");
    } finally {
      setIsSaving(false);
    }
  }
  return { isSaving, problem, save };
}

function FormProblem({ problem }: { problem: string | null }) {
  if (!problem) return null;
  return (
    <p className={`${styles["admin-event-problem"]} ${sharedStyles["admin-dialog-field-wide"]}`} role="alert">
      {problem}
    </p>
  );
}

function YesNoToggle({ label, isOn, onChange }: { label: string; isOn: boolean; onChange: (isOn: boolean) => void }) {
  return (
    <div className={sharedStyles["admin-dialog-field"]}>
      <span className={sharedStyles["admin-dialog-label"]}>{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={isOn}
        aria-label={label}
        className={styles["admin-event-toggle"]}
        onClick={() => onChange(!isOn)}
      >
        <span className={styles["admin-event-toggle-track"]} aria-hidden="true" />
        {isOn ? "Yes" : "No"}
      </button>
    </div>
  );
}

function EventForm({ onClose, onSaved }: { onClose: () => void; onSaved: (name: string) => void }) {
  const [name, setName] = useState("");
  const [guestLimit, setGuestLimit] = useState("");
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [place, setPlace] = useState("");
  const [price, setPrice] = useState("");
  const [activityCount, setActivityCount] = useState("");
  const [activityNames, setActivityNames] = useState<string[]>([]);
  const [hasFarmTour, setHasFarmTour] = useState(false);
  const [hasFood, setHasFood] = useState(false);
  const [rules, setRules] = useState("");
  const { isSaving, problem, save } = useSaving();

  // One name box per activity
  const activities = Array.from({ length: Math.min(MAX_ACTIVITIES, Number(activityCount)) }, (_, index) => activityNames[index] ?? "");

  function saveEvent() {
    void save(
      () =>
        createFarmEvent({
          name,
          guestLimit: Number(guestLimit),
          startsAt: new Date(`${date}T${time}:00+05:30`).toISOString(),
          place,
          price: Number(price),
          activities: activities.map((activity) => activity.trim()),
          hasFarmTour,
          hasFood,
          rules,
        }),
      () => onSaved(name.trim()),
    );
  }

  // pattern=".*\S.*": not only spaces
  return (
    <AdminDialog title="Create event" onClose={onClose} onSubmit={saveEvent} submitLabel={isSaving ? "Saving..." : "Create event"}>
      <AdminDialogField label="Event name" isWide>
        <input className={adminInputClassName} required pattern=".*\S.*" maxLength={100} value={name} onChange={(event) => setName(event.target.value)} />
      </AdminDialogField>
      <AdminDialogField label="Number of guests">
        <input
          className={adminInputClassName}
          type="number"
          required
          min={1}
          max={99999}
          value={guestLimit}
          onChange={(event) => setGuestLimit(digitsOnly(event.target.value, 5))}
        />
      </AdminDialogField>
      <AdminDialogField label="Event price (₹)">
        <input
          className={adminInputClassName}
          type="number"
          required
          min={0}
          value={price}
          onChange={(event) => setPrice(digitsOnly(event.target.value, 7))}
        />
      </AdminDialogField>
      <AdminDialogField label="Event date">
        <input className={adminInputClassName} type="date" required value={date} onChange={(event) => setDate(event.target.value)} />
      </AdminDialogField>
      <AdminDialogField label="Event time">
        <input className={adminInputClassName} type="time" required value={time} onChange={(event) => setTime(event.target.value)} />
      </AdminDialogField>
      <AdminDialogField label="Event place" isWide>
        <input className={adminInputClassName} required pattern=".*\S.*" maxLength={200} value={place} onChange={(event) => setPlace(event.target.value)} />
      </AdminDialogField>
      <AdminDialogField label="Number of activities" isWide>
        <input
          className={adminInputClassName}
          type="number"
          required
          min={0}
          max={MAX_ACTIVITIES}
          value={activityCount}
          onChange={(event) => setActivityCount(digitsOnly(event.target.value, 2))}
        />
      </AdminDialogField>
      {activities.map((activity, index) => (
        <AdminDialogField key={index} label={`Activity ${index + 1} name`}>
          <input
            className={adminInputClassName}
            required
            pattern=".*\S.*"
            maxLength={100}
            value={activity}
            onChange={(event) => {
              const names = [...activityNames];
              names[index] = event.target.value;
              setActivityNames(names);
            }}
          />
        </AdminDialogField>
      ))}
      {/* Keeps the two toggles side by side after an odd number of activities */}
      <div className={`${sharedStyles["admin-dialog-field-wide"]} ${styles["admin-event-toggles"]}`}>
        <YesNoToggle label="Farm tour" isOn={hasFarmTour} onChange={setHasFarmTour} />
        <YesNoToggle label="Food included" isOn={hasFood} onChange={setHasFood} />
      </div>
      <AdminDialogField label="Rules / notice" isWide>
        <textarea
          className={`${adminInputClassName} ${styles["admin-event-textarea"]}`}
          maxLength={2000}
          value={rules}
          onChange={(event) => setRules(event.target.value)}
        />
      </AdminDialogField>
      <FormProblem problem={problem} />
    </AdminDialog>
  );
}

function GuestForm({ eventId, onClose, onSaved }: { eventId: string; onClose: () => void; onSaved: (name: string) => void }) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [peopleCount, setPeopleCount] = useState("1");
  const [paymentStatus, setPaymentStatus] = useState<GuestPaymentStatus>("Pending");
  const { isSaving, problem, save } = useSaving();

  function saveGuest() {
    void save(
      () => addEventGuest(eventId, { name, phone, address, peopleCount: Number(peopleCount), paymentStatus }),
      () => onSaved(name.trim()),
    );
  }

  return (
    <AdminDialog title="Add guest" onClose={onClose} onSubmit={saveGuest} submitLabel={isSaving ? "Saving..." : "Add guest"}>
      <AdminDialogField label="Name">
        <input className={adminInputClassName} required pattern=".*\S.*" maxLength={100} value={name} onChange={(event) => setName(event.target.value)} />
      </AdminDialogField>
      <AdminDialogField label="Phone number">
        <input
          className={adminInputClassName}
          type="tel"
          inputMode="numeric"
          required
          pattern="[0-9]{10}"
          title="10-digit mobile number"
          value={phone}
          onChange={(event) => setPhone(phoneDigits(event.target.value))}
        />
      </AdminDialogField>
      <AdminDialogField label="Address" isWide>
        <input className={adminInputClassName} required pattern=".*\S.*" maxLength={300} value={address} onChange={(event) => setAddress(event.target.value)} />
      </AdminDialogField>
      <AdminDialogField label="Number of people attending">
        <input
          className={adminInputClassName}
          type="number"
          required
          min={1}
          value={peopleCount}
          onChange={(event) => setPeopleCount(digitsOnly(event.target.value, 5))}
        />
      </AdminDialogField>
      <AdminDialogField label="Payment status">
        <select className={adminInputClassName} value={paymentStatus} onChange={(event) => setPaymentStatus(event.target.value as GuestPaymentStatus)}>
          <option value="Pending">Pending</option>
          <option value="Paid">Paid</option>
        </select>
      </AdminDialogField>
      <FormProblem problem={problem} />
    </AdminDialog>
  );
}
