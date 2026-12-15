import { writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';

async function configure() {
  const prompt = createInterface({ input: stdin, output: stdout });
  try {
    const address = (await prompt.question('사내에서 안내받은 K-System ERP 접속 주소를 입력하세요. ')).trim();
    const url = URL.parse(address);
    if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
        url.search || url.hash || url.hostname.endsWith('.invalid')) {
      throw new Error('로그인 정보나 쿼리 문자열이 없는 실제 ERP 접속 주소를 입력하세요.');
    }
    const path = new URL('./erp.config.json', import.meta.url);
    const config = { adapter: 'ksystem-work-report', url: url.href };
    await writeFile(path, JSON.stringify(config, null, 2) + '\n', { flag: 'wx' });
    console.log('설정이 저장되었습니다. 현황판에서 ERP 로그인을 누른 뒤 지금 갱신을 실행하세요.');
  } finally {
    prompt.close();
  }
}

configure().catch(error => {
  console.error(error.code === 'EEXIST'
    ? '이 PC에는 이미 ERP 설정이 있습니다. 주소를 변경하려면 erp.config.json을 수정하세요.'
    : error.message);
  process.exitCode = 1;
});
