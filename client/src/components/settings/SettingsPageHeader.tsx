import { ChevronLeft } from "lucide-react";
import { Link } from "wouter";

/** En-tête commun des pages de Paramètres : retour, titre et phrase d’explication. */
export function SettingsPageHeader({ title, description }: { title: string; description?: string }) {
  return <>
    <Link href="/parametres" className="inline-flex items-center gap-1 text-sm text-primary hover:underline"><ChevronLeft className="h-4 w-4" />Retour aux paramètres</Link>
    <header><h1 className="text-[22px] font-bold tracking-tight text-foreground">{title}</h1>{description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}</header>
  </>;
}
