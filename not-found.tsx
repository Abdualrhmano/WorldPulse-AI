import Link from "next/link";

export default function NotFound() {
  return (
    <div className="py-24 text-center">
      <p className="kicker">404</p>
      <h1 className="mt-2 font-serif text-3xl font-bold">Not found · غير موجود · Introuvable</h1>
      <Link href="/" className="btn btn-primary mt-6">Home · الرئيسية · Accueil</Link>
    </div>
  );
}
