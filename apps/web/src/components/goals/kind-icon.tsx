"use client";

import {
  Barbell, BookOpen, Buildings, Drop, FileText, Handshake, Heartbeat, HouseLine, ImageSquare, LinkedinLogo, Notebook,
  PaperPlaneTilt, PersonSimpleTaiChi, Phone, PiggyBank, Star, UsersThree, type Icon,
} from "@phosphor-icons/react";

import { kindOf, type Kind } from "@/lib/goals/city";
import type { Area } from "@/lib/goals/period";

const ICON: Record<Kind, Icon> = {
  move: Barbell, journal: Notebook, water: Drop, read: BookOpen, stretch: PersonSimpleTaiChi, money: PiggyBank, network: LinkedinLogo,
  send: PaperPlaneTilt, paper: FileText, call: Phone, deal: Handshake, picture: ImageSquare, people: UsersThree, build: Buildings,
  health: Heartbeat, home: HouseLine, other: Star,
};

/** The picture a goal's own words suggest. */
export function KindIcon({ title, area = null, size = 22 }: { title: string; area?: Area | null; size?: number | string }) {
  const I = ICON[kindOf(title, area)];
  return <I size={size} weight="fill" aria-hidden />;
}
