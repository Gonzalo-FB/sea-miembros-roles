/* =====================================================================
   SEA · Web pública: TODO EL TEXTO Y LOS ENLACES ESTÁN AQUÍ
   ---------------------------------------------------------------------
   Para cambiar la web, edita solo este archivo y vuelve a publicar.
   - Textos entre comillas: cámbialos libremente.
   - links: adónde lleva cada botón.
   - numbers: las 3 cifras de "Sobre la SEA".
   - clubs: una tarjeta por club (logo = archivo en la carpeta logos/).
   - events: eventos de reserva. Si la API de eventos responde, la web
     muestra los próximos 3 eventos reales del calendario compartido.
   ===================================================================== */
window.SITE = {
  links: {
    app: "https://main.d182bmt62o12et.amplifyapp.com/",
    join: "https://main.d182bmt62o12et.amplifyapp.com/#solicitudes",      // Módulo 2: Solicitudes
    members: "https://main.d182bmt62o12et.amplifyapp.com/#directorio",    // Módulo 3: Miembros y roles
    calendar: "https://main.d182bmt62o12et.amplifyapp.com/#inicio",       // Módulo 4: Calendario (eventos públicos)
    eventsApi: "https://in71870rnf.execute-api.eu-north-1.amazonaws.com/public/events" // "" = usar solo los eventos de abajo
  },

  hero: {
    eyebrow: "Spanish Entrepreneurship Association",
    title: "Donde los estudiantes de Madrid empiezan a construir.",
    highlight: "empiezan a construir", // palabras del título que brillan en color
    text: "La SEA une a los clubs de emprendimiento de siete universidades: eventos, mentores y una comunidad que convierte ideas en proyectos.",
    join: "Únete",
    members: "Acceso miembros"
  },

  about: {
    eyebrow: "Sobre la SEA",
    title: "Una asociación, siete campus, una misma ambición.",
    text: "Conectamos a estudiantes con ganas de emprender: compartimos eventos entre clubs, abrimos puertas a fundadores e inversores y damos a cada club las herramientas para crecer.",
    numbers: [ // cifras editables: comprueba que son correctas antes de publicarlas
      { value: "7", label: "universidades" },
      { value: "7", label: "clubs de emprendimiento" },
      { value: "1", label: "calendario compartido" }
    ]
  },

  clubsTitle: "Nuestros clubs",
  clubsText: "Elige tu universidad y solicita unirte a su club.",
  clubs: [
    { code: "UC3M",  name: "Universidad Carlos III de Madrid",        logo: "logos/uc3m.png" },
    { code: "UPM",   name: "Universidad Politécnica de Madrid",       logo: "logos/upm.png" },
    { code: "ICADE", name: "Universidad Pontificia Comillas (ICADE)", logo: "logos/icade.svg" },
    { code: "UCJC",  name: "Universidad Camilo José Cela",            logo: "logos/ucjc.svg" },
    { code: "UCM",   name: "Universidad Complutense de Madrid",       logo: "logos/ucm.svg" },
    { code: "UE",    name: "Universidad Europea",                     logo: "logos/ue.svg" },
    { code: "CUNEF", name: "CUNEF Universidad",                       logo: "logos/cunef.svg" }
  ],

  eventsTitle: "Próximos eventos",
  eventsButton: "Ver calendario",
  events: [ // reserva, por si la API no responde. Fecha en formato AAAA-MM-DD
    { title: "Pitch night: ideas de primer año", date: "2026-12-10", place: "Campus Getafe",     club: "UC3M" },
    { title: "Networking inter-clubs SEA",       date: "2026-12-12", place: "Madrid",            club: "SEA" },
    { title: "Taller: validar tu idea en 48 h",  date: "2026-12-15", place: "ETSI Industriales", club: "UPM" }
  ],

  pastTitle: "Eventos pasados",
  pastText: "Algunas cosas que ya han pasado en los clubs y universidades de la comunidad.",
  pastEvents: [ // solo eventos reales, cada uno con su fuente (link)
    { title: "Taller AWS EC2", date: "2026-11-25", place: "Campus de Colmenarejo y online", club: "AWS SBG · UC3M", note: "Lanzar una máquina virtual y convertirla en servidor web.", link: "https://www.meetup.com/aws-sbg-at-charles-iii-univ-of-madrid-colmenarejo-campus/events/?type=past" },
    { title: "Taller AWS S3", date: "2026-11-18", place: "Campus de Colmenarejo y online", club: "AWS SBG · UC3M", note: "Publicar tu propia web en internet con Amazon S3.", link: "https://www.meetup.com/aws-sbg-at-charles-iii-univ-of-madrid-colmenarejo-campus/events/?type=past" },
    { title: "Taller AWS Lambda", date: "2026-11-11", place: "Campus de Colmenarejo y online", club: "AWS SBG · UC3M", note: "Tu primera función en Python convertida en una API.", link: "https://www.meetup.com/aws-sbg-at-charles-iii-univ-of-madrid-colmenarejo-campus/events/?type=past" },
    { title: "Empieza a crear con AWS", date: "2026-10-21", place: "Campus de Colmenarejo", club: "AWS SBG · UC3M", note: "Tres profesionales de AWS cuentan cómo empezaron. 33 asistentes.", link: "https://www.meetup.com/aws-sbg-at-charles-iii-univ-of-madrid-colmenarejo-campus/events/?type=past" },
    { title: "Emprender en España: oportunidades para marcar la diferencia", date: "2025-11-14", place: "Auditorio, Campus Almansa", club: "Club de Emprendimiento CUNEF", note: "Mesa redonda con Beatriz González (Seaya) y Antonio Iglesias (ex Endeavor).", link: "https://www.cunef.edu/en/cunef-universidad-promueve-la-cultura-emprendedora-en-la-era-de-la-ia-con-una-conferencia-dirigida-a-estudiantes/" },
    { title: "UEmprende Event, 3.ª edición", date: "2024-10-21", place: "Universidad Europea (Madrid, Valencia y online)", club: "Universidad Europea", note: "Más de 250 estudiantes, Design Thinking y concurso de pitches.", link: "https://universidadeuropea.com/noticias/uemprende-event-reune-mas-250-estudiantes/" }
  ],

  stepsTitle: "Únete en tres pasos",
  steps: [
    { title: "Elige tu club", text: "Busca el club de emprendimiento de tu universidad." },
    { title: "Envía tu solicitud", text: "Rellena un formulario corto: nombre, email y universidad." },
    { title: "Entra en la comunidad", text: "Cuando tu club te apruebe, recibirás acceso a la plataforma." }
  ],

  footer: {
    tagline: "SEA · Spanish Entrepreneurship Association · Clubs de emprendimiento universitario de Madrid",
    note: "Proyecto del hackathon AWS Student Builder Group at UC3M × SEA. No es una web oficial de la SEA ni de las universidades; los logotipos pertenecen a sus dueños."
  }
};
