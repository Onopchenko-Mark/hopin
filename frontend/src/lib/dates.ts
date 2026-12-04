// The one format for dates people read, such as "Dec 3, 2026, 5:30 p.m.",
// in Canadian English like the amounts (see money.ts)
const dateTime = new Intl.DateTimeFormat("en-CA", {
  dateStyle: "medium",
  timeStyle: "short",
});

export const formatDate = (date: string | number | Date) =>
  dateTime.format(new Date(date));
