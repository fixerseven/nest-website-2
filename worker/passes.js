// The passes sold online (Nath, 2026-11-30: Day, Owl and Week for now; Flexi Passes stay at the desk), and their prices in pesos. The Worker charges these amounts,
// whatever the browser sends, so change a price here (and on src/pages/coworking.html) together.
export const PASSES = {
  day:     { name: "Day Pass",          price: 400,  detail: "One day, 7 AM to 1 AM" },
  owl:     { name: "Owl Pass",          price: 550,  detail: "24 hours" },
  week:    { name: "Week Pass",         price: 1500, detail: "7 days in a row, 7 AM to 1 AM" },
};

// Days the space is closed or booked out (Entire Studio events, holidays), as YYYY-MM-DD.
// Checkout refuses these as a first day. Add a date here and merge to block it.
export const CLOSED_DAYS = [
  "2026-12-25",
  "2027-01-01",
];
