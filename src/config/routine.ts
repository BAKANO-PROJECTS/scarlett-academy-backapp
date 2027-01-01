export const routineOptions = {
  place: ["home_equipment", "gym"],
  goal: ["glutes", "full", "strength"],
  experience: ["beginner", "returning", "regular"],
} as const;

export type RoutineProfile = {
  [Key in keyof typeof routineOptions]: typeof routineOptions[Key][number]
} & { completedFirst: boolean };

export function routineRows({ place, goal, experience }: RoutineProfile) {
  const home = place === "home_equipment";
  const hip = home
    ? {
      exercise: "Hip thrust con mancuerna, espalda en el sofá", clip: "hip-thrust-mancuerna", sets: "4 × 10–12",
      guidance: "Apoya la espalda en un sofá firme. Sujeta la carga sobre la cadera y empuja con los talones.",
    }
    : {
      exercise: "Hip thrust con barra", clip: "hip-thrust-barra", sets: "4 × 8–10",
      guidance: "Apoya la espalda en el banco. Eleva la cadera y haz una pausa arriba sin arquear la espalda.",
    };
  const hinge = home
    ? {
      exercise: "Peso muerto rumano con mancuernas", clip: "peso-muerto-mancuernas", sets: "3 × 10–12",
      guidance: "Sujeta las mancuernas o un objeto firme con ambas manos. Lleva la cadera atrás y mantén el peso cerca de las piernas.",
    }
    : {
      exercise: "Peso muerto rumano con barra", clip: "peso-muerto-barra", sets: goal === "strength" ? "4 × 6–8" : "3 × 8–10",
      guidance: "Flexiona un poco las rodillas. Lleva la cadera atrás y mantén la barra cerca de las piernas.",
    };
  const sumo = {
    exercise: "Sentadilla sumo", clip: "sentadilla-sumo", sets: "3 × 10–12",
    guidance: "Sujeta una mancuerna o una carga firme con ambas manos. Abre los pies y dirige las rodillas hacia las puntas.",
  };
  const row = {
    exercise: "Remo con mancuerna", clip: null, sets: "3 × 10–12 por lado",
    guidance: "Apoya una mano en una superficie firme. Con la otra, lleva el peso hacia la cadera y baja con control.",
  };
  const press = {
    exercise: home ? "Press de pecho en el piso con mancuernas" : "Press inclinado con mancuernas",
    clip: null, sets: "3 × 8–12",
    guidance: "Empuja las mancuernas hacia arriba. Baja despacio con los codos ligeramente separados del cuerpo.",
  };
  const exercises = goal === "glutes" ? [hip, hinge, sumo] : goal === "strength" ? [hinge, sumo, row] : [sumo, row, press];
  return exercises.map(item => ({
    ...item,
    sets: experience === "regular" ? item.sets :
      (experience === "beginner" ? "1 × 8" : "2 × 8–10") + (item === row ? " por lado" : ""),
  }));
}
