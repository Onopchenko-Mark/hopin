import Link from "next/link";
import { SOURCE_URL } from "@/lib/site";

const link = "hover:underline hover:text-gray-800";

// Links every signed-out page carries
export default function SiteFooter() {
  return (
    <footer className="flex justify-center gap-6 pt-6 font-body text-sm text-gray-600">
      <Link href="/privacy" className={link}>
        Privacy
      </Link>
      <a
        href={SOURCE_URL}
        target="_blank"
        rel="noopener noreferrer"
        className={link}
      >
        GitHub
      </a>
    </footer>
  );
}
