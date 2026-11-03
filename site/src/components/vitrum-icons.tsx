import Image from "next/image";
import type { HTMLAttributes } from "react";

type IconProps = HTMLAttributes<HTMLSpanElement>;

function vitrumIcon(name: string) {
  return function VitrumIcon({ className = "", ...props }: IconProps) {
    return (
      <span {...props} aria-hidden="true" className={`vitrum-icon ${className}`}>
        <Image src={`/icons/vitrum/${name}.webp`} alt="" width={48} height={48} unoptimized draggable={false} />
      </span>
    );
  };
}

export const Check = vitrumIcon("Check");
export const Copy = vitrumIcon("Copy");
export const ChevronRight = vitrumIcon("ChevronRight");
export const Plus = vitrumIcon("Plus");
export const Gauge = vitrumIcon("Gauge");
export const GitPullRequest = vitrumIcon("GitPullRequest");
export const MessageSquare = vitrumIcon("MessageSquare");
export const ScanSearch = vitrumIcon("ScanSearch");
export const Server = vitrumIcon("Server");
export const ArrowUpRight = vitrumIcon("ArrowUpRight");
export const Menu = vitrumIcon("Menu");
export const X = vitrumIcon("X");
export const ArrowDown = vitrumIcon("ArrowDown");
export const FileCode2 = vitrumIcon("FileCode2");
export const GitBranch = vitrumIcon("GitBranch");
export const ScanLine = vitrumIcon("ScanLine");
export const ShieldCheck = vitrumIcon("ShieldCheck");
export const Sparkles = vitrumIcon("Sparkles");
export const KeyRound = vitrumIcon("KeyRound");
export const Terminal = vitrumIcon("Terminal");
export const Shield = vitrumIcon("Shield");
export const Wallet = vitrumIcon("Wallet");
