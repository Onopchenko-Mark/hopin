// Two map pins joined by a dashed route, drawn in the text color so it
// flips with the theme. Decorative: the tagline below says what it means.
export default function DestinationArt() {
  return (
    <svg
      viewBox="0 0 250 250"
      className="w-2/3 aspect-square text-gray-900"
      fill="none"
      stroke="currentColor"
      strokeWidth={7.2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M3.8 136.4C3.8 170.47 31.53 204.31 61.45 229.69C91.37 204.31 119.1 170.47 119.1 136.4A57.65 57.65 0 0 0 3.8 136.4Z" />
      <path d="M47.61 118.03A23 23 0 1 1 39.29 130.25" />
      <path d="M45.78 215.34A39.6 16.1 0 1 0 77.12 215.34" />
      <path d="M157.65 47.95C157.65 74.13 178.96 100.14 201.95 119.64C224.94 100.14 246.25 74.13 246.25 47.95A44.3 44.3 0 0 0 161.14 30.71" />
      <circle cx="201.95" cy="47.95" r="17.6" />
      <path d="M189.91 108.61A30.46 12.4 0 1 0 213.99 108.61" />
      <path
        d="M154.5 119.95H152.75A23.76 23.76 0 0 0 152.75 167.48H215.5A31.11 31.11 0 0 1 215.5 229.7H118.25"
        strokeDasharray="5 14.36"
      />
    </svg>
  );
}
