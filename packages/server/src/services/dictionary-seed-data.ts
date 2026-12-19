export interface StarterDictEntry {
  headword: string;
  pos: string;
  phonetic?: string;
  synonyms?: string[];
  definitions: Array<{ en: string; ru: string; example?: string }>;
}

export const STARTER_DICTIONARY_ENTRIES: StarterDictEntry[] = [
  {
    headword: 'affect',
    pos: 'noun',
    phonetic: '/ˈæf.ekt/',
    synonyms: ['emotion', 'feeling', 'mood'],
    definitions: [
      {
        en: 'In psychology, the observable expression of emotion or underlying feeling tone.',
        ru: 'аффект; эмоциональное состояние или его внешнее проявление (в психологии)',
        example: 'The patient displayed a blunted affect during the interview.',
      },
    ],
  },
  {
    headword: 'attachment',
    pos: 'noun',
    phonetic: '/əˈtætʃ.mənt/',
    synonyms: ['bond', 'affection'],
    definitions: [
      {
        en: 'A deep and enduring emotional bond connecting one person to another across time and space (Bowlby).',
        ru: 'привязанность; глубокая эмоциональная связь (теория привязанности Боулби)',
      },
    ],
  },
  {
    headword: 'availability heuristic',
    pos: 'noun',
    definitions: [
      {
        en: 'A mental shortcut relying on immediate examples that come to mind when evaluating a topic or probability.',
        ru: 'эвристика доступности — склонность оценивать вероятность события по тому, насколько легко приходят на ум примеры',
      },
    ],
  },
  {
    headword: 'bias',
    pos: 'noun',
    phonetic: '/ˈbaɪ.əs/',
    synonyms: ['prejudice', 'skew', 'distortion'],
    definitions: [
      {
        en: 'A systematic pattern of deviation from norm or rationality in judgment.',
        ru: 'когнитивное искажение; предвзятость; систематическое смещение в суждениях',
      },
    ],
  },
  {
    headword: 'catharsis',
    pos: 'noun',
    phonetic: '/kəˈθɑːr.sɪs/',
    synonyms: ['release', 'purging'],
    definitions: [
      {
        en: 'The process of releasing strong or repressed emotions, providing psychological relief.',
        ru: 'катарсис; эмоциональная разрядка, освобождение от подавленных переживаний',
      },
    ],
  },
  {
    headword: 'cognition',
    pos: 'noun',
    phonetic: '/kɒɡˈnɪʃ.ən/',
    synonyms: ['thought', 'perception', 'mental processing'],
    definitions: [
      {
        en: 'The mental action or process of acquiring knowledge and understanding through thought, experience, and the senses.',
        ru: 'познание; когнитивные процессы (мышление, восприятие, память, внимание)',
      },
    ],
  },
  {
    headword: 'cognitive dissonance',
    pos: 'noun',
    definitions: [
      {
        en: 'Psychological discomfort experienced when holding two or more contradictory beliefs, values, or attitudes simultaneously.',
        ru: 'когнитивный диссонанс — внутренний дискомфорт от противоречия между убеждениями или поступками',
      },
    ],
  },
  {
    headword: 'conditioning',
    pos: 'noun',
    phonetic: '/kənˈdɪʃ.ən.ɪŋ/',
    definitions: [
      {
        en: 'A behavioral process whereby a response becomes more frequent or predictable in a given environment through association or reinforcement.',
        ru: 'обусловливание (классическое или оперантное); выработка условного рефлекса/привычки',
      },
    ],
  },
  {
    headword: 'confirmation bias',
    pos: 'noun',
    definitions: [
      {
        en: 'The tendency to search for, interpret, and recall information in a way that confirms pre-existing beliefs.',
        ru: 'предвзятость подтверждения — склонность искать и замечать только то, что подтверждает уже имеющиеся убеждения',
      },
    ],
  },
  {
    headword: 'consciousness',
    pos: 'noun',
    phonetic: '/ˈkɒn.ʃəs.nəs/',
    synonyms: ['awareness'],
    definitions: [
      {
        en: 'The state of being awake and aware of one’s surroundings, thoughts, and internal experiences.',
        ru: 'сознание; осознанность; состояние бодрствования и субъективного переживания',
      },
    ],
  },
  {
    headword: 'countertransference',
    pos: 'noun',
    definitions: [
      {
        en: 'A therapist’s emotional redirection or unconscious reaction toward a client.',
        ru: 'контрперенос — эмоциональная реакция терапевта на клиента в психотерапии',
      },
    ],
  },
  {
    headword: 'defense mechanism',
    pos: 'noun',
    definitions: [
      {
        en: 'An unconscious psychological strategy used to protect oneself from anxiety or unacceptable impulses.',
        ru: 'защитный механизм психики — бессознательный способ снизить тревогу и защитить «Я»',
      },
    ],
  },
  {
    headword: 'dissociation',
    pos: 'noun',
    phonetic: '/dɪˌsəʊ.siˈeɪ.ʃən/',
    definitions: [
      {
        en: 'A disconnection between a person’s thoughts, memories, feelings, actions, or sense of identity.',
        ru: 'диссоциация; отстранение, расщепление целостности восприятия, памяти или чувства «Я»',
      },
    ],
  },
  {
    headword: 'ego',
    pos: 'noun',
    phonetic: '/ˈiː.ɡəʊ/',
    definitions: [
      {
        en: 'In Freudian theory, the largely conscious part of the mind that mediates between instinctual drives (id), moral standards (superego), and reality.',
        ru: 'Эго («Я»); в психоанализе — структура психики, согласующая импульсы (Ид), нормы (Супер-Эго) и реальность',
      },
    ],
  },
  {
    headword: 'empathy',
    pos: 'noun',
    phonetic: '/ˈem.pə.θi/',
    synonyms: ['compassion', 'understanding'],
    definitions: [
      {
        en: 'The capacity to understand or feel what another person is experiencing from within their frame of reference.',
        ru: 'эмпатия; сопереживание, способность понимать эмоциональное состояние другого человека',
      },
    ],
  },
  {
    headword: 'empirical',
    pos: 'adjective',
    phonetic: '/ɪmˈpɪr.ɪ.kəl/',
    synonyms: ['observational', 'experimental'],
    definitions: [
      {
        en: 'Based on, concerned with, or verifiable by observation or experience rather than pure theory.',
        ru: 'эмпирический; основанный на опыте, наблюдении и эксперименте, а не только на теории',
      },
    ],
  },
  {
    headword: 'framing',
    pos: 'noun',
    phonetic: '/ˈfreɪ.mɪŋ/',
    definitions: [
      {
        en: 'The way information is presented or worded, which strongly influences how people interpret it and make decisions.',
        ru: 'фрейминг; подача или «рамка» информации, влияющая на восприятие и выбор',
      },
    ],
  },
  {
    headword: 'heuristic',
    pos: 'noun',
    phonetic: '/hjʊəˈrɪs.tɪk/',
    synonyms: ['rule of thumb', 'mental shortcut'],
    definitions: [
      {
        en: 'A practical mental shortcut or rule of thumb that enables fast problem-solving and judgments, though not guaranteed to be optimal.',
        ru: 'эвристика; упрощённое правило или ментальный ярлык для быстрого принятия решений',
      },
    ],
  },
  {
    headword: 'introspection',
    pos: 'noun',
    phonetic: '/ˌɪn.trəˈspek.ʃən/',
    synonyms: ['self-reflection', 'self-examination'],
    definitions: [
      {
        en: 'The examination or observation of one’s own mental and emotional processes.',
        ru: 'интроспекция; самонаблюдение, обращение внимания внутрь собственных мыслей и чувств',
      },
    ],
  },
  {
    headword: 'metacognition',
    pos: 'noun',
    definitions: [
      {
        en: 'Awareness and understanding of one’s own thought processes (“thinking about thinking”).',
        ru: 'метапознание; осознание и контроль собственных мыслительных процессов («мышление о мышлении»)',
      },
    ],
  },
  {
    headword: 'neuroplasticity',
    pos: 'noun',
    definitions: [
      {
        en: 'The ability of the brain to reorganize itself by forming new neural connections throughout life.',
        ru: 'нейропластичность — способность мозга перестраивать и образовывать новые нейронные связи на протяжении жизни',
      },
    ],
  },
  {
    headword: 'paradigm',
    pos: 'noun',
    phonetic: '/ˈpær.ə.daɪm/',
    synonyms: ['framework', 'model', 'pattern'],
    definitions: [
      {
        en: 'A typical example, pattern, or overarching theoretical framework of a scientific discipline.',
        ru: 'парадигма; господствующая теоретическая модель или система взглядов',
      },
    ],
  },
  {
    headword: 'perception',
    pos: 'noun',
    phonetic: '/pəˈsep.ʃən/',
    definitions: [
      {
        en: 'The organization, identification, and interpretation of sensory information to represent and understand the environment.',
        ru: 'восприятие; процесс осмысления и интерпретации сенсорной информации',
      },
    ],
  },
  {
    headword: 'phenomenon',
    pos: 'noun',
    phonetic: '/fəˈnɒm.ɪ.nən/',
    synonyms: ['occurrence', 'event'],
    definitions: [
      {
        en: 'A fact, occurrence, or observable event, especially one whose cause or explanation is studied.',
        ru: 'феномен; явление, наблюдаемый факт',
      },
    ],
  },
  {
    headword: 'priming',
    pos: 'noun',
    phonetic: '/ˈpraɪ.mɪŋ/',
    definitions: [
      {
        en: 'A phenomenon whereby exposure to one stimulus influences a response to a subsequent stimulus without conscious guidance.',
        ru: 'прайминг (эффект предшествования) — неосознаваемое влияние предыдущего стимула на последующее восприятие или поведение',
      },
    ],
  },
  {
    headword: 'projection',
    pos: 'noun',
    phonetic: '/prəˈdʒek.ʃən/',
    definitions: [
      {
        en: 'A defense mechanism in which an individual attributes their own unacceptable thoughts, feelings, or motives to another person.',
        ru: 'проекция — защитный механизм приписывания собственных неприемлемых чувств или мотивов другим людям',
      },
    ],
  },
  {
    headword: 'rationalization',
    pos: 'noun',
    definitions: [
      {
        en: 'Creating plausible-sounding logical excuses to justify behaviors or feelings that are actually driven by other motives.',
        ru: 'рационализация — придумывание логичных оправданий для поступков или чувств, вызванных иными (часто неосознанными) причинами',
      },
    ],
  },
  {
    headword: 'reinforcement',
    pos: 'noun',
    phonetic: '/ˌriː.ɪnˈfɔːs.mənt/',
    definitions: [
      {
        en: 'In behavioral psychology, a consequence that increases the likelihood of a behavior recurring.',
        ru: 'подкрепление (положительное или отрицательное) — стимул, усиливающий вероятность повторения поведения',
      },
    ],
  },
  {
    headword: 'repress',
    pos: 'verb',
    phonetic: '/rɪˈpres/',
    synonyms: ['suppress', 'push down'],
    definitions: [
      {
        en: 'To unconsciously exclude distressing memories, thoughts, or desires from conscious awareness.',
        ru: 'вытеснять (в бессознательное); подавлять болезненные воспоминания или импульсы',
      },
    ],
  },
  {
    headword: 'repression',
    pos: 'noun',
    phonetic: '/rɪˈpreʃ.ən/',
    definitions: [
      {
        en: 'The unconscious blocking of unpleasant emotions, impulses, or memories from awareness.',
        ru: 'вытеснение — бессознательное исключение травмирующих мыслей и чувств из сознания',
      },
    ],
  },
  {
    headword: 'resilience',
    pos: 'noun',
    phonetic: '/rɪˈzɪl.jəns/',
    synonyms: ['adaptability', 'toughness'],
    definitions: [
      {
        en: 'The capacity to recover quickly from difficulties, stress, or adversity.',
        ru: 'жизнестойкость; психологическая устойчивость, способность восстанавливаться после трудностей',
      },
    ],
  },
  {
    headword: 'salience',
    pos: 'noun',
    phonetic: '/ˈseɪ.li.əns/',
    synonyms: ['prominence', 'noticeability'],
    definitions: [
      {
        en: 'The quality by which an item or stimulus stands out from its neighbors and grabs attention.',
        ru: 'заметность; значимость, выделенность стимула, привлекающая внимание',
      },
    ],
  },
  {
    headword: 'schema',
    pos: 'noun',
    phonetic: '/ˈskiː.mə/',
    synonyms: ['mental framework', 'cognitive structure'],
    definitions: [
      {
        en: 'A cognitive framework or mental blueprint that helps organize and interpret information.',
        ru: 'когнитивная схема; устойчивая ментальная структура, организующая знания и ожидания о мире',
      },
    ],
  },
  {
    headword: 'self-efficacy',
    pos: 'noun',
    definitions: [
      {
        en: 'An individual’s belief in their capacity to execute behaviors necessary to produce specific performance outcomes (Bandura).',
        ru: 'самоэффективность — вера человека в собственную способность справиться с задачей и достичь результата (Бандура)',
      },
    ],
  },
  {
    headword: 'stimulus',
    pos: 'noun',
    phonetic: '/ˈstɪm.jʊ.ləs/',
    synonyms: ['trigger', 'cue', 'prompt'],
    definitions: [
      {
        en: 'A thing or event that evokes a specific functional or behavioral reaction.',
        ru: 'стимул; раздражитель, вызывающий реакцию организма или психики',
      },
    ],
  },
  {
    headword: 'sublimation',
    pos: 'noun',
    definitions: [
      {
        en: 'A mature defense mechanism in which socially unacceptable impulses are transformed into constructive or socially valued activities.',
        ru: 'сублимация — перенаправление внутренних импульсов в социально приемлемую и творческую деятельность',
      },
    ],
  },
  {
    headword: 'transference',
    pos: 'noun',
    phonetic: '/trænsˈfɜː.rəns/',
    definitions: [
      {
        en: 'The unconscious redirection of feelings and attitudes from a significant past figure onto another person, especially a therapist.',
        ru: 'перенос — бессознательное перенесение чувств и ожиданий из прошлого опыта на другого человека (часто терапевта)',
      },
    ],
  },
  {
    headword: 'unconscious',
    pos: 'noun',
    phonetic: '/ʌnˈkɒn.ʃəs/',
    definitions: [
      {
        en: 'Mental processes that occur automatically and are not directly available to conscious introspection.',
        ru: 'бессознательное; психические процессы, протекающие вне прямого осознания',
      },
    ],
  },
  {
    headword: 'validity',
    pos: 'noun',
    phonetic: '/vəˈlɪd.ə.ti/',
    definitions: [
      {
        en: 'The extent to which a test, measurement, or study accurately measures what it claims to measure.',
        ru: 'валидность; степень, в которой тест или исследование действительно измеряет заявленный конструкт',
      },
    ],
  },
  {
    headword: 'working memory',
    pos: 'noun',
    definitions: [
      {
        en: 'A cognitive system with limited capacity that temporarily holds and manipulates information needed for complex tasks.',
        ru: 'рабочая (оперативная) память — система временного удержания и обработки информации в реальном времени',
      },
    ],
  },
  {
    headword: 'ambivalent',
    pos: 'adjective',
    phonetic: '/æmˈbɪv.ə.lənt/',
    synonyms: ['conflicted', 'uncertain'],
    definitions: [
      {
        en: 'Having mixed feelings or contradictory ideas about someone or something.',
        ru: 'амбивалентный; испытывающий противоречивые, двойственные чувства',
      },
    ],
  },
  {
    headword: 'anecdotal',
    pos: 'adjective',
    phonetic: '/ˌæn.ɪkˈdəʊ.təl/',
    definitions: [
      {
        en: 'Based on personal accounts or isolated examples rather than systematic research or reliable facts.',
        ru: 'основанный на отдельных случаях/личных историях (несистематический, нестатистический)',
      },
    ],
  },
  {
    headword: 'correlate',
    pos: 'verb',
    phonetic: '/ˈkɒr.ə.leɪt/',
    definitions: [
      {
        en: 'To have a mutual relationship or statistical connection in which one thing changes alongside another.',
        ru: 'коррелировать; находиться во взаимосвязи (без обязательной причинно-следственной связи)',
      },
    ],
  },
  {
    headword: 'nuance',
    pos: 'noun',
    phonetic: '/ˈnjuː.ɑːns/',
    synonyms: ['subtlety', 'shade of meaning'],
    definitions: [
      {
        en: 'A subtle difference in or shade of meaning, expression, or feeling.',
        ru: 'нюанс; тонкий оттенок смысла или различие',
      },
    ],
  },
  {
    headword: 'ubiquitous',
    pos: 'adjective',
    phonetic: '/juːˈbɪk.wɪ.təs/',
    synonyms: ['omnipresent', 'pervasive'],
    definitions: [
      {
        en: 'Present, appearing, or found everywhere.',
        ru: 'вездесущий; повсеместно распространённый',
      },
    ],
  },
];
