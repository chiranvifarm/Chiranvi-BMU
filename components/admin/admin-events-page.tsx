"use client";

import { useEffect, useRef, useState } from "react";
import {
  addEventGuest,
  cancelGuestTicket,
  countBargained,
  countPeople,
  countRevenue,
  countTickets,
  createFarmEvent,
  markGuestPaid,
  useFarmEvents,
  type EventGuest,
  type FarmEvent,
  type GuestPaymentStatus,
} from "@/store/admin-events-store";
import { AdminFeatureGate } from "./admin-panel-layout";
import { AdminDialog, AdminDialogField, AdminPageTop, adminInputClassName, useAdminCan, useAdminToast } from "./admin-shared";
import dashboardStyles from "./admin-dashboard.module.css";
import sharedStyles from "./admin-shared.module.css";
import styles from "./admin-events-page.module.css";

/*
  Events (/admin/events): farm events and the guests coming to them.
    list       one card per event, with its guests, tickets and revenue; Create event opens the event form
    one event  clicking a card shows its details and guest list; Add guest opens the guest form
    ticket     only for guests who have paid: shown as soon as they are added and from the guest list; it
               downloads as a picture (PNG), drawn by drawTicket below
    payment    Mark as paid (a pending guest, then their ticket opens) and Cancel ticket (a paid guest), both
               asked once more; only for roles that may Edit on Events. What they paid is the full price, or
               the amount typed when they bargained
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
// "₹1,200 of ₹1,500": what the bargained bookings paid, of their full price
function bargainedText(event: FarmEvent) {
  const { paid, fullPrice } = countBargained(event);
  return fullPrice ? `₹${paid.toLocaleString("en-IN")} of ₹${fullPrice.toLocaleString("en-IN")}` : "₹0";
}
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
  // The guest whose ticket is open. Just added: known by name and phone, as saving doesn't answer an id
  const [ticketGuest, setTicketGuest] = useState<Pick<EventGuest, "name" | "phone"> & { id?: string } | null>(null);
  // Mark as paid / Cancel ticket, waiting for a yes
  const [paymentChange, setPaymentChange] = useState<PaymentChange | null>(null);
  const { showToast, toast } = useAdminToast();

  const openEvent = events.find((event) => event.id === openEventId);
  const shownTicketGuest =
    ticketGuest &&
    openEvent?.guests.findLast((guest) =>
      ticketGuest.id ? guest.id === ticketGuest.id : guest.name === ticketGuest.name && guest.phone === ticketGuest.phone,
    );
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
        <GuestList event={openEvent} words={words} onShowTicket={setTicketGuest} onChangePayment={setPaymentChange} />
        {isFormOpen && (
          <GuestForm
            event={openEvent}
            onClose={() => setIsFormOpen(false)}
            onSaved={(guest) => {
              setIsFormOpen(false);
              if (guest.paymentStatus === "Paid") setTicketGuest(guest);
              showToast(`${guest.name} added`);
            }}
          />
        )}
        {paymentChange && (
          <PaymentChangePopup
            event={openEvent}
            change={paymentChange}
            onClose={() => setPaymentChange(null)}
            onSaved={() => {
              const { guest, to } = paymentChange;
              setPaymentChange(null);
              if (to === "Paid") setTicketGuest(guest);
              showToast(to === "Paid" ? `${guest.name} marked as paid` : `${guest.name}'s ticket cancelled`);
            }}
          />
        )}
        {shownTicketGuest && <TicketPopup event={openEvent} guest={shownTicketGuest} onClose={() => setTicketGuest(null)} />}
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
            <dl className={styles["admin-event-card-totals"]}>
              <div>
                <dt className={styles["admin-event-detail-label"]}>Tickets generated</dt>
                <dd className={styles["admin-event-detail-value"]}>{countTickets(event)}</dd>
              </div>
              <div>
                <dt className={styles["admin-event-detail-label"]}>Revenue collected</dt>
                <dd className={styles["admin-event-detail-value"]}>₹{countRevenue(event).toLocaleString("en-IN")}</dd>
              </div>
              <div>
                <dt className={styles["admin-event-detail-label"]}>Bargained amount</dt>
                <dd className={styles["admin-event-detail-value"]}>{bargainedText(event)}</dd>
              </div>
            </dl>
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

type PaymentChange = { guest: EventGuest; to: "Paid" | "Cancelled" };

const PAYMENT_STATUS_CLASS_NAMES: Record<GuestPaymentStatus, string> = {
  Paid: dashboardStyles["admin-status-delivered"],
  Pending: dashboardStyles["admin-status-pending"],
  Cancelled: sharedStyles["admin-status-cancelled"],
};

function GuestList({
  event,
  words,
  onShowTicket,
  onChangePayment,
}: {
  event: FarmEvent;
  words: string;
  onShowTicket: (guest: EventGuest) => void;
  onChangePayment: (change: PaymentChange) => void;
}) {
  const canEdit = useAdminCan("edit");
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
              <th scope="col">Ticket</th>
            </tr>
          </thead>
          <tbody>
            {guests.map((guest) => (
              <tr key={guest.id}>
                <td>
                  <span className={dashboardStyles["admin-orders-customer"]}>{guest.name}</span>
                </td>
                <td>
                  <a href={`tel:+91${guest.phone}`} className={sharedStyles["admin-phone-link"]}>
                    {guest.phone}
                  </a>
                </td>
                <td className={styles["admin-event-guest-address"]}>{guest.address}</td>
                <td>{guest.peopleCount}</td>
                <td>
                  <span className={`${dashboardStyles["admin-status"]} ${PAYMENT_STATUS_CLASS_NAMES[guest.paymentStatus]}`}>
                    {guest.paymentStatus}
                  </span>
                </td>
                <td>
                  <span className={sharedStyles["admin-row-buttons"]}>
                    {guest.paymentStatus === "Paid" && (
                      <button
                        type="button"
                        className={sharedStyles["admin-small-button"]}
                        aria-label={`Ticket for ${guest.name}`}
                        onClick={() => onShowTicket(guest)}
                      >
                        Ticket
                      </button>
                    )}
                    {guest.paymentStatus === "Paid" && canEdit && (
                      <button
                        type="button"
                        className={sharedStyles["admin-small-button-danger"]}
                        aria-label={`Cancel ticket for ${guest.name}`}
                        onClick={() => onChangePayment({ guest, to: "Cancelled" })}
                      >
                        Cancel ticket
                      </button>
                    )}
                    {guest.paymentStatus === "Pending" && canEdit && (
                      <button
                        type="button"
                        className={sharedStyles["admin-small-button"]}
                        aria-label={`Mark ${guest.name} as paid`}
                        onClick={() => onChangePayment({ guest, to: "Paid" })}
                      >
                        Mark as paid
                      </button>
                    )}
                    {(guest.paymentStatus === "Cancelled" || (guest.paymentStatus === "Pending" && !canEdit)) && "—"}
                  </span>
                </td>
              </tr>
            ))}
            {guests.length === 0 && (
              <tr>
                <td colSpan={6} className={dashboardStyles["admin-orders-empty"]}>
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

// Asks once more before a guest is marked as paid or their ticket is cancelled: neither can be undone here
function PaymentChangePopup({
  event,
  change: { guest, to },
  onClose,
  onSaved,
}: {
  event: FarmEvent;
  change: PaymentChange;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { isSaving, problem, save } = useSaving();
  const isCancelling = to === "Cancelled";
  const total = event.price * guest.peopleCount;
  const { amountPaid, amountFields } = useAmountPaid(total);
  return (
    <AdminDialog
      title={isCancelling ? "Cancel this ticket?" : "Mark as paid?"}
      onClose={onClose}
      onSubmit={() => void save(() => (isCancelling ? cancelGuestTicket(guest.id) : markGuestPaid(guest.id, amountPaid)), onSaved)}
      submitLabel={isSaving ? "Saving..." : isCancelling ? "Yes, cancel ticket" : "Mark as paid"}
      isDanger={isCancelling}
    >
      <p className={`${sharedStyles["admin-dialog-field-wide"]} ${styles["admin-event-question"]}`}>
        {guest.name} · {guest.peopleCount} {guest.peopleCount === 1 ? "person" : "people"} · {formatPrice(isCancelling ? (guest.amountPaid ?? 0) : total)}
        <br />
        {isCancelling
          ? "They will no longer count as a guest, and the amount is taken off the revenue. This can't be undone."
          : "Their ticket will be generated, and the amount is added to the revenue."}
      </p>
      {!isCancelling && amountFields}
      <FormProblem problem={problem} />
    </AdminDialog>
  );
}

// ---------- Ticket ----------

const TICKET_WIDTH = 720;
const TICKET_PADDING = 48;

// Splits text into lines that fit; a word too long for a line is cut
function wrapText(pen: CanvasRenderingContext2D, text: string, maxWidth: number) {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    const longer = line ? `${line} ${word}` : word;
    if (pen.measureText(longer).width <= maxWidth) {
      line = longer;
      continue;
    }
    if (line) lines.push(line);
    line = "";
    for (const letter of word) {
      if (line && pen.measureText(line + letter).width > maxWidth) {
        lines.push(line);
        line = "";
      }
      line += letter;
    }
  }
  return [...lines, line];
}

/*
  Draws the ticket: the logo, the event (name, date, time, place, activities), then below the torn line the
  guest, the number of people, the amount paid and the event's rules. Its height follows the text, so it is
  worked out first and drawn after.
*/
async function drawTicket(canvas: HTMLCanvasElement, event: FarmEvent, guest: EventGuest) {
  const logo = new Image();
  logo.src = "/images/brand/chiranvi-farm-logo.webp";
  const pageStyle = getComputedStyle(canvas);
  const headingFont = `${pageStyle.getPropertyValue("--font-ubuntu")}, sans-serif`;
  const textFont = `${pageStyle.getPropertyValue("--font-poppins")}, sans-serif`;
  const fonts = { title: `700 42px ${headingFont}`, label: `500 20px ${textFont}`, value: `600 26px ${textFont}`, rules: `500 20px ${textFont}` };
  await Promise.all([logo.decode(), ...Object.values(fonts).map((font) => document.fonts.load(font))]);
  const pen = canvas.getContext("2d");
  if (!pen) throw new Error("This browser can't draw the ticket");

  const startsAt = new Date(event.startsAt);
  const inIndia = { timeZone: "Asia/Kolkata" } as const;
  const date = startsAt.toLocaleDateString("en-IN", { ...inIndia, weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const time = startsAt.toLocaleTimeString("en-IN", { ...inIndia, hour: "numeric", minute: "2-digit" });
  const fullWidth = TICKET_WIDTH - TICKET_PADDING * 2;

  const texts: { text: string; font: string; colour: string; y: number }[] = [];
  let y = 212;
  function addText(text: string, font: string, colour: string, lineHeight: number) {
    pen!.font = font;
    // The rules keep the line breaks they were typed with
    for (const line of text.split("\n").flatMap((paragraph) => wrapText(pen!, paragraph, fullWidth))) {
      texts.push({ text: line, font, colour, y });
      y += lineHeight;
    }
  }
  function addDetail(label: string, value: string) {
    y += 20;
    addText(label, fonts.label, "#6b736c", 32);
    addText(value, fonts.value, "#1b2a20", 36);
  }
  addText(event.name, fonts.title, "#1f4d2e", 52);
  addDetail("Date", date);
  addDetail("Time", time);
  addDetail("Place", event.place);
  if (event.activities.length) addDetail("Activities", event.activities.join(", "));
  y += 36;
  const tearAt = y;
  y += 20;
  addDetail("Guest", guest.name);
  addDetail("Number of people", String(guest.peopleCount));
  addDetail("Amount paid", formatPrice(guest.amountPaid ?? 0));
  if (event.rules) {
    y += 20;
    addText("Rules / notice", fonts.label, "#6b736c", 32);
    addText(event.rules, fonts.rules, "#1b2a20", 30);
  }

  // Setting the size also clears the canvas
  canvas.width = TICKET_WIDTH;
  canvas.height = y + TICKET_PADDING;
  pen.fillStyle = "#ffffff";
  pen.beginPath();
  pen.roundRect(0, 0, canvas.width, canvas.height, 28);
  pen.fill();
  // Top band with the logo, and the yellow line under it
  pen.globalCompositeOperation = "source-atop";
  pen.fillStyle = "#fbf3e1";
  pen.fillRect(0, 0, canvas.width, 160);
  pen.fillStyle = "#f5bf2c";
  pen.fillRect(0, 160, canvas.width, 8);
  pen.globalCompositeOperation = "source-over";
  pen.drawImage(logo, TICKET_PADDING, 30, 215, 100);

  pen.textBaseline = "top";
  for (const { text, font, colour, y: top } of texts) {
    pen.font = font;
    pen.fillStyle = colour;
    pen.fillText(text, TICKET_PADDING, top);
  }

  // The torn line, with a notch cut out on each side
  pen.strokeStyle = "#c99a1e";
  pen.lineWidth = 3;
  pen.setLineDash([12, 10]);
  pen.beginPath();
  pen.moveTo(36, tearAt);
  pen.lineTo(canvas.width - 36, tearAt);
  pen.stroke();
  pen.globalCompositeOperation = "destination-out";
  for (const x of [0, canvas.width]) {
    pen.beginPath();
    pen.arc(x, tearAt, 22, 0, Math.PI * 2);
    pen.fill();
  }
  pen.globalCompositeOperation = "source-over";
}

// The guest's ticket with a Download button. What is shown is exactly the picture that downloads.
function TicketPopup({ event, guest, onClose }: { event: FarmEvent; guest: EventGuest; onClose: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [drawing, setDrawing] = useState<"busy" | "done" | "failed">("busy");

  useEffect(() => {
    if (!canvasRef.current) return;
    drawTicket(canvasRef.current, event, guest).then(
      () => setDrawing("done"),
      (error) => {
        console.error("Could not draw the ticket", error);
        setDrawing("failed");
      },
    );
  }, [event, guest]);

  function download() {
    const link = document.createElement("a");
    link.href = canvasRef.current!.toDataURL("image/png");
    link.download = `ticket-${guest.name}-${event.name}`.replace(/[^\p{L}\p{M}\p{N}]+/gu, "-").slice(0, 80) + ".png";
    link.click();
  }

  return (
    <AdminDialog title="Guest ticket" onClose={onClose} onSubmit={download} submitLabel="Close" hasOnlyCloseButton>
      <div className={`${sharedStyles["admin-dialog-field-wide"]} ${styles["admin-event-ticket"]}`}>
        <canvas
          ref={canvasRef}
          role="img"
          aria-label={`Ticket: ${event.name}, ${formatEventTime(event.startsAt)}, ${event.place}. ${guest.name}, ${guest.peopleCount} people`}
          className={styles["admin-event-ticket-picture"]}
        />
        {drawing === "failed" && <FormProblem problem="Couldn't make the ticket. Close it and try again." />}
        <button type="submit" className={sharedStyles["admin-dialog-submit"]} disabled={drawing !== "done"}>
          Download ticket
        </button>
      </div>
    </AdminDialog>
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

function YesNoToggle({
  label,
  isOn,
  onChange,
  onText = "Yes",
  offText = "No",
}: {
  label: string;
  isOn: boolean;
  onChange: (isOn: boolean) => void;
  onText?: string;
  offText?: string;
}) {
  return (
    <div className={sharedStyles["admin-dialog-field"]}>
      <span className={sharedStyles["admin-dialog-label"]}>{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={isOn}
        aria-label={`${label}: ${isOn ? onText : offText}`}
        className={styles["admin-event-toggle"]}
        onClick={() => onChange(!isOn)}
      >
        <span className={styles["admin-event-toggle-track"]} aria-hidden="true" />
        {isOn ? onText : offText}
      </button>
    </div>
  );
}

// What a guest paid: the total, or (Bargained) a lower amount typed in. Used by Add guest and Mark as paid.
function useAmountPaid(total: number) {
  const [isBargained, setIsBargained] = useState(false);
  const [bargainedAmount, setBargainedAmount] = useState("");
  const amountFields = total > 0 && (
    <>
      <YesNoToggle
        label="Amount"
        isOn={!isBargained}
        onChange={(isTotalPaid) => setIsBargained(!isTotalPaid)}
        onText={`Total paid (${formatPrice(total)})`}
        offText="Bargained"
      />
      {isBargained && (
        <AdminDialogField label={`Amount paid (₹), total ${formatPrice(total)}`}>
          <input
            className={adminInputClassName}
            type="number"
            required
            min={0}
            max={total}
            value={bargainedAmount}
            onChange={(event) => setBargainedAmount(digitsOnly(event.target.value, 9))}
          />
        </AdminDialogField>
      )}
    </>
  );
  return { amountPaid: isBargained && total > 0 ? Number(bargainedAmount) : total, amountFields };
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

function GuestForm({ event: farmEvent, onClose, onSaved }: { event: FarmEvent; onClose: () => void; onSaved: (guest: Pick<EventGuest, "name" | "phone" | "paymentStatus">) => void }) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [peopleCount, setPeopleCount] = useState("1");
  const [paymentStatus, setPaymentStatus] = useState<GuestPaymentStatus>("Pending");
  const { amountPaid, amountFields } = useAmountPaid(farmEvent.price * Number(peopleCount));
  const { isSaving, problem, save } = useSaving();

  function saveGuest() {
    void save(
      () =>
        addEventGuest(farmEvent.id, {
          name,
          phone,
          address,
          peopleCount: Number(peopleCount),
          paymentStatus,
          amountPaid: paymentStatus === "Paid" ? amountPaid : null,
        }),
      () => onSaved({ name: name.trim(), phone, paymentStatus }),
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
      {paymentStatus === "Paid" && amountFields}
      <FormProblem problem={problem} />
    </AdminDialog>
  );
}
