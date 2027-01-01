import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { assertLocalDemo, DEMO_CODE, DEMO_PEOPLE } from "./local-only-check.mjs";

/*
  Demo data for the local database: one person per role, the website's starting products and one event.
  Running it again adds nothing twice and keeps what you changed.
*/

// Migrations that correct the starting products: on an empty database they ran before there were any
const PRODUCT_CORRECTIONS = ["0043_new_milk_and_ghee_photos.sql", "0044_new_paneer_photo.sql", "0045_two_paneer_products.sql"];
const DEMO_EVENT_ID = "00000000-0000-4000-8000-000000000001";
const DEMO_GUEST_ID = "00000000-0000-4000-8000-000000000002";
const DEMO_ADDRESS_ID = "00000000-0000-4000-8000-000000000003";

// The cards list isn't exported by store/products-store.ts, so it is read from the file's text
export function readStartingCards(projectFolder) {
  const source = readFileSync(path.join(projectFolder, "store/products-store.ts"), "utf8");
  const list = source.match(/const startingProducts: ShopProduct\[\] = (\[[\s\S]*?\r?\n\]);/)?.[1];
  if (!list) throw new Error("Couldn't find startingProducts in store/products-store.ts. Update scripts/demo/seed.mjs.");
  return new Function("hoursAgo", `return ${list}`)((hours) => new Date(Date.now() - hours * 3600000).toISOString());
}

async function addPeople(db) {
  const [owner, manager, agent, customer] = DEMO_PEOPLE;
  // 0003 adds the real team: not wanted here. The owner row can only be changed this way (0007).
  await db.query("set local chiranvi.owner_change = 'allowed'");
  await db.query(
    `update public.staff_members set mobile_number = $1, name = $2, password_kind = 'pin'
      where role_id = 'owner' and mobile_number !~ '^50000000'`,
    [owner.mobileNumber, owner.name],
  );
  await db.query("delete from public.staff_members where mobile_number !~ '^50000000'");
  for (const [person, roleId] of [[manager, "manager"], [agent, "delivery-agent"]]) {
    await db.query(
      "insert into public.staff_members (mobile_number, name, role_id, title) values ($1, $2, $3, 'Demo') on conflict (mobile_number) do nothing",
      [person.mobileNumber, person.name, roleId],
    );
  }
  for (const person of DEMO_PEOPLE) {
    await db.query("insert into auth.users (phone) values ($1) on conflict (phone) do nothing", [`91${person.mobileNumber}`]);
  }
  await db.query(
    "update auth.users set encrypted_password = extensions.crypt($1, extensions.gen_salt('bf')) where phone = $2 and encrypted_password is null",
    [DEMO_CODE, `91${owner.mobileNumber}`],
  );
  // Managers start without the new Events page; here they get it, so it can be tried with both logins
  await db.query(
    `update public.panel_roles
        set permissions = permissions || '{"events": {"view": true, "create": true, "edit": true, "delete": false, "export": false}}'
      where id = 'manager' and not permissions ? 'events'`,
  );

  await db.query(
    `insert into public.customers (user_id, customer_code, mobile_number, first_name, last_name, primary_address, location, pincode, profile_completed_at)
     select id, $2, $1, 'Demo', 'Customer', '1 Demo Street', 'Indiranagar', '560038', now() from auth.users where phone = '91' || $1
     on conflict (mobile_number) do nothing`,
    [customer.mobileNumber, `CUS-${Number(customer.mobileNumber).toString(36).toUpperCase()}`],
  );
  await db.query(
    `insert into public.addresses (id, customer_id, name, mobile_number, house_and_street, area, pincode, is_default)
     select $1, id, 'Demo Customer', mobile_number, '1 Demo Street', 'Indiranagar', '560038', true from public.customers where mobile_number = $2
     on conflict do nothing`,
    [DEMO_ADDRESS_ID, customer.mobileNumber],
  );
}

async function addProducts(db, projectFolder) {
  const { rows } = await db.query("select exists (select 1 from public.product_pages) or exists (select 1 from public.product_cards) as found");
  if (rows[0].found) return;
  const { startingProductPages } = await import(pathToFileURL(path.join(projectFolder, "components/product/product-page-data.ts")).href);
  for (const [index, page] of startingProductPages.entries()) {
    await db.query("insert into public.product_pages (slug, page, sort_order, is_starting_page) values ($1, $2, $3, true)", [page.slug, JSON.stringify(page), index]);
  }
  const paise = (rupees) => (rupees === undefined ? null : Math.round(rupees * 100));
  for (const [index, card] of readStartingCards(projectFolder).entries()) {
    await db.query(
      `insert into public.product_cards (product_id, name, category, pack_size, price_paise, original_price_paise, subscription_price_paise,
         stock, is_visible, show_on_best_sellers, best_seller_order, units_per_day, image_source, image_width, image_height, sort_order)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
      [card.productId, card.name, card.category, card.packSize, paise(card.price), paise(card.originalPrice), paise(card.subscriptionPrice),
        card.stock, card.isVisible, Boolean(card.showOnBestSellers), card.bestSellerOrder ?? null, card.unitsPerDay,
        card.imageSource ?? null, card.imageWidth ?? null, card.imageHeight ?? null, index],
    );
  }
  for (const file of PRODUCT_CORRECTIONS) {
    await db.query(readFileSync(path.join(projectFolder, "supabase/migrations", file), "utf8"));
  }
}

async function addEvent(db) {
  await db.query(
    `insert into public.events (id, name, guest_limit, starts_at, place, price_paise, activities, has_farm_tour, has_food, rules, created_by)
     values ($1, 'Demo farm day', 50, now() + interval '14 days', 'Chiranvi Farm', 50000, '{Milking,Tractor ride}', true, true, 'Please wear closed shoes.', $2)
     on conflict (id) do nothing`,
    [DEMO_EVENT_ID, DEMO_PEOPLE[0].mobileNumber],
  );
  await db.query(
    `insert into public.event_guests (id, event_id, name, phone, address, people_count, payment_status)
     values ($1, $2, 'Demo Guest', '5000000010', 'Indiranagar, Bengaluru', 2, 'Paid') on conflict (id) do nothing`,
    [DEMO_GUEST_ID, DEMO_EVENT_ID],
  );
}

// db: a client connected to env.DATABASE_URL
export async function seedDemoData(db, env, projectFolder) {
  assertLocalDemo(env, "add demo data");
  await db.query("begin");
  try {
    await addPeople(db);
    await addProducts(db, projectFolder);
    await addEvent(db);
    await db.query("commit");
  } catch (error) {
    await db.query("rollback");
    throw error;
  }
}
