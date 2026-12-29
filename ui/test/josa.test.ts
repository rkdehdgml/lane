import { expect, test } from 'vitest'
import { josa } from '../src/josa'
test('a particle follows the last sound', () => {
  expect([josa('ItemController.java', '을'), josa('세션', '과'), josa('서버', '이'), josa('Main class', '을'), josa('CODE_1', '은'), josa('서울', '으로'), josa('JDK 17', '으로'), josa('JDK 10', '으로'), josa('이름 (2)', '을'), josa('Goals', '을'), josa('', '을')])
    .toEqual(['ItemController.java를', '세션과', '서버가', 'Main class를', 'CODE_1은', '서울로', 'JDK 17로', 'JDK 10으로', '이름 (2)를', 'Goals를', '를'])
})
