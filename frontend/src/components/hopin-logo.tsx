import Link from "next/link";

export default function HopinLogo() {
  return (
    <Link
      href="/home"
      className="flex items-center gap-2 rounded-md text-gray-900"
    >
      {/* currentColor follows the link's text color, so it flips with the theme */}
      {/* The favicon (app/icon.svg) uses the same path */}
      <svg
        viewBox="0 0 49 49"
        width={28}
        height={28}
        fill="currentColor"
        fillRule="evenodd"
        aria-hidden="true"
        focusable="false"
      >
        <path d="M16.33 3.45a3.37 3.37 0 1 0 6.74 0a3.37 3.37 0 1 0-6.74 0ZM25.93 3.45a3.37 3.37 0 1 0 6.74 0a3.37 3.37 0 1 0-6.74 0ZM9.95 2.45L15.5 8C17.3 9.8 20 10.4 23 8.9V11.65H13.15L6.95 5.45A2.12 2.12 0 0 1 9.95 2.45ZM39.05 2.45L33.5 8C31.7 9.8 29 10.4 26 8.9V11.65H35.85L42.05 5.45A2.12 2.12 0 0 0 39.05 2.45ZM14 14.4H35C39.5 14.4 42 18.8 42 21H43V20.25A1.45 1.45 0 0 1 44.45 18.8H47.55A1.45 1.45 0 0 1 47.55 21.7H45V22.5L43.8 24.7Q43.55 25 42.8 25H6.2Q5.45 25 5.2 24.7L4 22.5V21.7H1.45A1.45 1.45 0 0 1 1.45 18.8H4.55A1.45 1.45 0 0 1 6 20.25V21H7C7 18.8 9.5 14.4 14 14.4ZM0 34.45A6.5 6.5 0 0 1 6.5 27.95H42.5A6.5 6.5 0 0 1 49 34.45V42.05H31.7V33.6H17.3V42.05H0ZM5.8 35.05a4.25 4.25 0 1 0 8.5 0a4.25 4.25 0 1 0-8.5 0ZM8.7 35.05a1.35 1.35 0 1 0 2.7 0a1.35 1.35 0 1 0-2.7 0ZM34.7 35.05a4.25 4.25 0 1 0 8.5 0a4.25 4.25 0 1 0-8.5 0ZM37.6 35.05a1.35 1.35 0 1 0 2.7 0a1.35 1.35 0 1 0-2.7 0ZM20 36.4H29V42.05H20ZM4.95 45H15.15V46.4A3.5 2.6 0 0 1 11.65 49H8.45A3.5 2.6 0 0 1 4.95 46.4ZM33.85 45H44.05V46.4A3.5 2.6 0 0 1 40.55 49H37.35A3.5 2.6 0 0 1 33.85 46.4Z" />
      </svg>
      <span className="font-heading text-xl font-bold tracking-tight">
        HopIn
      </span>
    </Link>
  );
}
