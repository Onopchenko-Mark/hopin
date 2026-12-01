import Image from "next/image";
import Link from "next/link";

export default function HopinLogo() {
  return (
    <Link
      href="/home"
      className="flex items-center gap-2 rounded-md text-gray-900"
    >
      <Image src="/logo.png" alt="" width={28} height={28} />
      <span className="font-heading text-xl font-bold tracking-tight">
        HopIn
      </span>
    </Link>
  );
}
