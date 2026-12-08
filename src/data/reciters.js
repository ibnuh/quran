// cdnId: qurancdn full-surah audio (with verse timings).
// cloudId: alquran.cloud per-verse audio.
// everyAyah: everyayah.com per-verse folder, used as a fallback when the
// sources above fail to load or play. minshawi-kids has no everyayah folder.
export default [
  // Both full surah (qurancdn.com) and per-verse (alquran.cloud) available
  {
    id: 'alafasy',
    name: 'Mishari Rashid al-Afasy',
    cdnId: 7,
    cloudId: 'ar.alafasy',
    everyAyah: 'Alafasy_128kbps'
  },
  {
    id: 'alafasy-alt',
    name: 'Mishari Rashid al-Afasy (Alt)',
    cdnId: 173,
    cloudId: 'ar.alafasy',
    everyAyah: 'Alafasy_128kbps'
  },
  {
    id: 'abdulbasit-murattal',
    name: 'AbdulBaset AbdulSamad (Murattal)',
    cdnId: 2,
    cloudId: 'ar.abdulbasitmurattal',
    everyAyah: 'Abdul_Basit_Murattal_192kbps'
  },
  {
    id: 'abdulbasit-mujawwad',
    name: 'AbdulBaset AbdulSamad (Mujawwad)',
    cdnId: 1,
    cloudId: 'ar.abdulsamad',
    everyAyah: 'Abdul_Basit_Mujawwad_128kbps'
  },
  {
    id: 'sudais',
    name: 'Abdur-Rahman as-Sudais',
    cdnId: 3,
    cloudId: 'ar.abdurrahmaansudais',
    everyAyah: 'Abdurrahmaan_As-Sudais_192kbps'
  },
  {
    id: 'shatri',
    name: 'Abu Bakr al-Shatri',
    cdnId: 4,
    cloudId: 'ar.shaatree',
    everyAyah: 'Abu_Bakr_Ash-Shaatree_128kbps'
  },
  {
    id: 'rifai',
    name: 'Hani ar-Rifai',
    cdnId: 5,
    cloudId: 'ar.hanirifai',
    everyAyah: 'Hani_Rifai_192kbps'
  },
  {
    id: 'husary',
    name: 'Mahmoud Khalil Al-Husary',
    cdnId: 6,
    cloudId: 'ar.husary',
    everyAyah: 'Husary_128kbps'
  },
  {
    id: 'husary-muallim',
    name: 'Mahmoud Khalil Al-Husary (Muallim)',
    cdnId: 12,
    cloudId: 'ar.husary',
    everyAyah: 'Husary_Muallim_128kbps'
  },
  {
    id: 'minshawi',
    name: 'Mohamed Siddiq al-Minshawi',
    cdnId: 9,
    cloudId: 'ar.minshawi',
    everyAyah: 'Minshawy_Murattal_128kbps'
  },
  {
    id: 'minshawi-kids',
    name: 'Mohamed Siddiq al-Minshawi (Kids Repeat)',
    cdnId: 168,
    cloudId: 'ar.minshawi'
  },
  {
    id: 'shuraym',
    name: "Sa'ud ash-Shuraym",
    cdnId: 10,
    cloudId: 'ar.saoodshuraym',
    everyAyah: 'Saood_ash-Shuraym_128kbps'
  },
  {
    id: 'dussary',
    name: 'Yasser Ad-Dussary',
    cdnId: 97,
    cloudId: null,
    everyAyah: 'Yasser_Ad-Dussary_128kbps'
  },
  {
    id: 'tunaiji',
    name: 'Khalifah Al Tunaiji',
    cdnId: 161,
    cloudId: null,
    everyAyah: 'khalefa_al_tunaiji_64kbps'
  },

  // Per-verse audio only (alquran.cloud)
  {
    id: 'basfar',
    name: 'Abdullah Basfar',
    cdnId: null,
    cloudId: 'ar.abdullahbasfar',
    everyAyah: 'Abdullah_Basfar_192kbps'
  },
  {
    id: 'ajamy',
    name: 'Ahmed al-Ajamy',
    cdnId: null,
    cloudId: 'ar.ahmedajamy',
    everyAyah: 'ahmed_ibn_ali_al_ajamy_128kbps'
  },
  {
    id: 'sowaid',
    name: 'Ayman Sowaid',
    cdnId: null,
    cloudId: 'ar.aymanswoaid',
    everyAyah: 'Ayman_Sowaid_64kbps'
  },
  {
    id: 'hudhaify',
    name: 'Hudhaify',
    cdnId: null,
    cloudId: 'ar.hudhaify',
    everyAyah: 'Hudhaify_128kbps'
  },
  {
    id: 'husary-mujawwad',
    name: 'Husary (Mujawwad)',
    cdnId: null,
    cloudId: 'ar.husarymujawwad',
    everyAyah: 'Husary_128kbps_Mujawwad'
  },
  {
    id: 'akhbar',
    name: 'Ibrahim Akhdar',
    cdnId: null,
    cloudId: 'ar.ibrahimakhbar',
    everyAyah: 'Ibrahim_Akhdar_32kbps'
  },
  {
    id: 'muaiqly',
    name: 'Maher Al Muaiqly',
    cdnId: null,
    cloudId: 'ar.mahermuaiqly',
    everyAyah: 'MaherAlMuaiqly128kbps'
  },
  {
    id: 'minshawi-mujawwad',
    name: 'Minshawy (Mujawwad)',
    cdnId: null,
    cloudId: 'ar.minshawimujawwad',
    everyAyah: 'Minshawy_Mujawwad_192kbps'
  },
  {
    id: 'ayyoub',
    name: 'Muhammad Ayyoub',
    cdnId: null,
    cloudId: 'ar.muhammadayyoub',
    everyAyah: 'Muhammad_Ayyoub_128kbps'
  },
  {
    id: 'jibreel',
    name: 'Muhammad Jibreel',
    cdnId: null,
    cloudId: 'ar.muhammadjibreel',
    everyAyah: 'Muhammad_Jibreel_128kbps'
  },
  {
    id: 'parhizgar',
    name: 'Parhizgar',
    cdnId: null,
    cloudId: 'ar.parhizgar',
    everyAyah: 'Parhizgar_48kbps'
  }
]
