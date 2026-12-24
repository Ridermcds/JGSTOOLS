import React from "react";
import { useSpecularSheen } from "../hooks/useSpecularSheen";

interface GlassCardProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
  sheen?: boolean;
  className?: string;
}

export const GlassCard: React.FC<GlassCardProps> = ({
  children,
  sheen = true,
  className = "",
  ...rest
}) => {
  const sheenHandlers = useSpecularSheen<HTMLDivElement>();

  return (
    <div
      {...rest}
      {...(sheen ? sheenHandlers : {})}
      className={`liquid-card ${sheen ? "liquid-sheen" : ""} rounded-[24px] ${className}`}
    >
      <div className="relative z-10 h-full">{children}</div>
    </div>
  );
};
