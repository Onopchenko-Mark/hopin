import Image from "next/image";
import Link from "next/link";

export default function HopinLogo() {
  return (
    <div className="w-full flex justify-start md:justify-start pt-4">
      <Link
        key="hopin-logo"
        href="/home"
        className="flex flex-row items-center gap-2 md:gap-6 p-2 md:p-4"
      >
        <Image src="/logo.png" alt="HopIn Logo" width={30} height={20} />
        <h6 className="font-bold text-2xl md:text-5xl">HopIn</h6>
      </Link>
    </div>
  );
}
