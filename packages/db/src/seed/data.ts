// 개발용 시드 데이터 정의. 실제 인물·회사 정보가 아닌 가상의 데이터다.

export const SEED_PASSWORD = 'weave-dev-1234';
export const SEED_EMAIL_DOMAIN = 'sae-a.test';

export const PEOPLE: Array<[handle: string, name: string, title: string]> = [
  ['alice', '김지은', '플랫폼팀 리드'],
  ['bob', '이민준', '백엔드 개발자'],
  ['carol', '박서연', '프론트엔드 개발자'],
  ['dave', '최도윤', 'QA 엔지니어'],
  ['erin', '정하은', '프로덕트 디자이너'],
  ['frank', '강시우', 'DevOps 엔지니어'],
  ['grace', '조수아', '데이터 엔지니어'],
  ['henry', '윤지호', '보안 담당'],
  ['iris', '장예린', '영업 매니저'],
  ['jack', '임준서', '생산관리'],
  ['kate', '한채원', '인사 담당'],
  ['leo', '오현우', '재무 담당'],
  ['mia', '서지아', '마케팅'],
  ['noah', '신건우', '구매 담당'],
  ['olivia', '권다은', '품질관리'],
  ['paul', '황우진', '물류 담당'],
  ['quinn', '안소율', '디자인 리드'],
  ['ryan', '송민재', '모바일 개발자'],
  ['sara', '전유나', 'CS 담당'],
  ['tom', '홍승현', '법무 담당'],
  ['uma', '유하린', '베트남 법인'],
  ['victor', '고태윤', '베트남 법인'],
  ['wendy', '문서윤', '인도네시아 법인'],
  ['xavier', '양재원', '과테말라 법인'],
  ['yuna', '손나은', '아이티 법인'],
  ['zack', '배준혁', '미국 법인'],
  ['amy', '백지민', '전략기획'],
  ['ben', '허도현', '총무'],
  ['cindy', '남궁 리아', 'ESG 담당'],
  ['dan', '노은찬', '인턴'],
];

export const WORKSPACES = [
  { slug: 'sae-a', name: '세아상역', memberCount: 30 },
  { slug: 'weave-dev', name: '세아위브 개발팀', memberCount: 12 },
] as const;

/** [이름, 공개 여부, 주제] — 워크스페이스별. #general은 자동 생성 */
export const CHANNELS: Record<string, Array<[string, 'public' | 'private', string]>> = {
  'sae-a': [
    ['공지', 'public', '전사 공지사항'],
    ['random', 'public', '자유롭게 이야기해요'],
    ['영업', 'public', '바이어 미팅, 오더 현황'],
    ['생산-베트남', 'public', '베트남 법인 생산 현황'],
    ['품질', 'public', '품질 이슈 공유'],
    ['esg', 'public', 'ESG 활동과 보고'],
    ['인사팀', 'private', '인사팀 내부 채널'],
    ['경영지원', 'private', '재무·총무·법무'],
  ],
  'weave-dev': [
    ['dev', 'public', '세아위브 개발'],
    ['배포', 'public', '배포 일정과 결과'],
    ['디자인', 'public', '디자인 시스템 논의'],
    ['보안-검토', 'private', '보안 검토 결과'],
  ],
};

export const PHRASES = [
  '오늘 회의록 공유드립니다',
  '배포 일정 확인 부탁드려요',
  '바이어 미팅 결과 정리했습니다',
  '샘플 발송 완료했습니다',
  '이번 주 생산 계획 업데이트입니다',
  '품질 검사 결과 첨부합니다',
  '확인했습니다. 감사합니다!',
  '내일 오전 10시에 이야기해요',
  '자료 검토하고 의견 드릴게요',
  '스레드로 이어서 논의하겠습니다',
  'PR 리뷰 부탁드립니다',
  '테스트 환경에 배포했어요',
  '원단 입고가 하루 늦어질 예정입니다',
  '선적 일정이 확정되었습니다',
  '디자인 시안 업데이트했습니다',
  '점심 같이 하실 분?',
  '휴가 일정 공유드려요',
  '보고서 초안 올렸습니다',
  '이 부분은 다시 확인이 필요해 보여요',
  '좋은 아이디어네요 👍',
];

export const EMOJIS = [
  'thumbsup',
  'heart',
  'tada',
  'eyes',
  'white_check_mark',
  'pray',
  'joy',
  'fire',
];
