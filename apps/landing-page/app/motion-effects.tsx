"use client";

import { useEffect } from "react";

/**
 * Revela cada parte uma única vez ao entrar na tela. Nunca reexecuta e nunca deixa
 * conteúdo escondido: sem IntersectionObserver, tudo aparece; e uma rede de segurança
 * mostra o que já está na tela se o observer não disparar.
 */
export function MotionEffects() {
  useEffect(() => {
    const targets = document.querySelectorAll<HTMLElement>("[data-reveal]");
    if (!("IntersectionObserver" in window)) {
      targets.forEach((el) => el.classList.add("is-in"));
      return;
    }

    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          entry.target.classList.add("is-in");
          io.unobserve(entry.target);
        }
      },
      { rootMargin: "0px 0px -10% 0px", threshold: 0.08 },
    );
    targets.forEach((el) => io.observe(el));

    const safety = window.setTimeout(() => {
      targets.forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.top < window.innerHeight && r.bottom > 0) el.classList.add("is-in");
      });
    }, 2500);

    // Vídeos decorativos: parados sob movimento reduzido, pausados fora da tela.
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    const videos = document.querySelectorAll<HTMLVideoElement>("video[data-loop]");
    const vio = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const video = entry.target as HTMLVideoElement;
        if (entry.isIntersecting && !reduce.matches) void video.play().catch(() => undefined);
        else video.pause();
      }
    });
    videos.forEach((video) => vio.observe(video));

    return () => {
      io.disconnect();
      vio.disconnect();
      window.clearTimeout(safety);
    };
  }, []);

  return null;
}
