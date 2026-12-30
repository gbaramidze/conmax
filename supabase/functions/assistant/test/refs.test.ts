import assert from 'node:assert/strict'
import { test } from 'node:test'
import { weight } from '../letters.ts'
import { bare, lostMarks, markedText, markRules, readable, refsOf, settled, tidyMarks } from '../refs.ts'
import { pieces } from '../translate.ts'

const html = (s: string) => {
  const { text, refs } = markedText(s, 'html')
  return { text: readable(text), refs }
}

test('ссылка со словами переводится, адрес модель не видит', () => {
  const { text, refs } = html('<p>Подпишите <a href="https://disk.example/d?a=1&amp;b=2">договор поставки</a> до 11.01.2027.</p>')
  assert.equal(text, 'Подпишите [договор поставки](#1) до 11.01.2027.')
  assert.deepEqual(refs.links, { 1: { href: 'https://disk.example/d?a=1&b=2', label: 'договор поставки' } })
})

test('голый адрес — метка целиком, точка остаётся в тексте', () => {
  const { text, refs } = markedText('Чертёж: https://files.example/a/b.pdf. Ждём ответ', 'text')
  assert.equal(text, 'Чертёж: [link1]. Ждём ответ')
  assert.deepEqual(refs.links[1], { href: 'https://files.example/a/b.pdf', label: 'files.example/a/b.pdf' })
})

test('виден один адрес, а ссылка ведёт на другой — показан настоящий', () => {
  assert.equal(html('<a href="https://evil.example/x">https://bank.example</a>').refs.links[1].label, 'evil.example/x')
  assert.equal(html('<a href="https://bank.example/?utm=1">www.bank.example</a>').refs.links[1].label, 'www.bank.example')
})

test('опасные и пустые ссылки не попадают, почта и телефон', () => {
  const { text, refs } = html('<a href="javascript:alert(1)">жми</a> <a name="x">якорь</a> <a href="mailto:a@b.ge">a@b.ge</a> <a href="tel:+995555">+995 555</a>')
  assert.equal(text, 'жми якорь a@b.ge [link1]')
  assert.deepEqual(refs.links, { 1: { href: 'tel:+995555', label: '+995 555' } })
})

test('картинки: логотип, картинка-ссылка, точка-шпион и скрытая', () => {
  const { text, refs } = html(
    '<p>Привет</p><p><img src="cid:logo1" width="120" alt="Лого"></p><a href="https://shop.example"><img src="https://shop.example/b.png" style="width:300px"></a>' +
      '<img src="https://track.example/o.gif" width="1" height="1"><img src="https://x.example/h.png" style="display:none"><img src="http://old.example/a.png">',
  )
  assert.equal(text, 'Привет\n[image1]\n[image2]')
  assert.deepEqual(refs.images, {
    1: { src: 'cid:logo1', alt: 'Лого', width: 120, href: null },
    2: { src: 'https://shop.example/b.png', alt: '', width: 300, href: 'https://shop.example' },
  })
  assert.equal(refs.missed, false)
})

test('картинка в ячейке таблицы остаётся в своей строке', () => {
  assert.equal(html('<table><tr><td><img src="cid:a"></td><td>Кассета</td><td>46</td></tr></table>').text, '[image1] | Кассета | 46')
})

test('после картинки абзац начинается с новой строки', () => {
  assert.equal(html('<a href="https://a.example"><img src="cid:a"></a>\r\n<p>С уважением</p><p><img src="cid:b"> Ника</p>').text, '[image1]\nС уважением\n[image2] Ника')
})

test('плитка рассылки: картинка, заголовок-ссылка и абзац', () => {
  const { text } = html('<a href="https://shop.example/1"><img src="cid:a"><h3>Скидка на <b>анкеры</b></h3><p>Только в январе</p></a>')
  assert.equal(text, '[image1]\n[Скидка на анкеры](#1)\nТолько в январе')
})

test('ссылка на целый абзац: слова текстом, адрес следом', () => {
  const long = 'Подробное описание работ по фасаду. '.repeat(8).trim()
  const { text, refs } = html(`<a href="https://a.example/p">${long}</a>`)
  assert.equal(text, `${long} [link1]`)
  assert.equal(refs.links[1].label, 'a.example/p')
})

test('слишком большая картинка остаётся в оригинале', () => {
  const { text, refs } = html(`<p>Фото</p><img src="data:image/png;base64,${'A'.repeat(400_000)}">`)
  assert.deepEqual([text, refs.missed, refs.images], ['Фото', true, {}])
})

test('спрятанная ссылка и знаки меток в письме', () => {
  assert.deepEqual(html('<div style="display:none"><a href="https://a.example">x y</a></div>Текст').refs.links, {})
  assert.equal(html('\ue000l7\ue001 <a href="https://a.example">пункт [2]</a>').text, 'l7 [пункт (2)](#1)')
})

test('длинный абзац не режется посреди ссылки', () => {
  const { text } = markedText(`<p>${'Длинное предложение про бетон и сроки. '.repeat(3)}<a href="https://a.example">Договор № 5. Приложение. Смета</a> ${'и ещё одно. '.repeat(8)}</p>`, 'html')
  const parts = pieces(text, 24)
  assert.ok(parts.length > 5 && parts.every((p) => weight(p.text) <= 24))
  assert.equal(parts.filter((p) => readable(p.text).includes('[Договор № 5. Приложение. Смета](#1)')).length, 1)
})

test('метки модели приводятся к одному виду', () => {
  assert.equal(tidyMarks('[supply contract] (#1), [here](2), [ссылка 3], [Image4], [სურათი 5]'), '[supply contract](#1), [here](#2), [link3], [image4], [image5]')
})

test('недописанная метка ждёт конца', () => {
  const shown = (s: string) => s.slice(0, settled(s))
  assert.equal(shown('Sign the [supply con'), 'Sign the ')
  assert.equal(shown('Sign the [supply contract](#1'), 'Sign the ')
  assert.equal(shown('Sign the [supply contract](#1) by'), 'Sign the [supply contract](#1) by')
  assert.equal(shown('See [link1] now'), 'See [link1] now')
})

test('потерянная метка встаёт в конец куска', () => {
  assert.equal(lostMarks('[договор](#1) и [link2]\n[image1]', 'the [contract](#1)'), ' [link2] [image1]')
  assert.equal(lostMarks('[договор](#1)', 'the contract'), ' [link1]')
  assert.equal(lostMarks('без меток', 'no marks'), '')
})

test('сверка идёт без меток, правила — только когда метки есть', () => {
  assert.equal(bare('Оплатите [счёт 418](#12), см. [link3] и [image4]').replace(/\s+/g, ' '), 'Оплатите счёт 418, см. и ')
  assert.equal(markRules('Обычный текст (1)'), '')
  assert.match(markRules('[link3] и [слова](#2)'), /\[link3\].*\[words\]\(#2\)/)
})

test('на сайт уходят ссылки только своих кусков', () => {
  const { text, refs } = markedText('<a href="https://a.example">один</a><p></p><a href="https://b.example">два</a><img src="cid:c">', 'html')
  assert.deepEqual(Object.keys(refsOf(refs, text.split('\n')[0]).links), ['1'])
})
