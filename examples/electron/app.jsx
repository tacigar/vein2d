import { useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { VeinView } from 'vein2d-electron/react'

const block = ms => { for (const start = performance.now(); performance.now() - start < ms;); }

function App() {
  const cards = useRef(null)
  const [news, setNews] = useState('')
  const [shown, setShown] = useState(true)
  const [zoom, width, height] = news.split(' ')
  return (
    <div className="page">
      <div className="side">
        <p>Reactのサイドバー</p>
        <input placeholder="文字も打てます" />
        <p>倍率 <span id="zoom">{zoom}</span>%</p>
        <p>大きさ <span id="size">{width} × {height}</span></p>
        <button id="shown" onClick={() => setShown(!shown)}>{shown ? 'カードを閉じる' : 'カードを開く'}</button>
      </div>
      <div className="behind" />
      {!shown ? <div className="cards closed" /> : (
        <VeinView className="cards" view="cards_view" ref={cards} onMessage={setNews}>
          <div className="panel">
            <button id="all" onClick={() => cards.current.send('all')}>全体を見る</button>
            <button id="card" onClick={() => cards.current.send('card')}>真ん中のカードへ</button>
            <button id="block" onClick={() => block(3000)}>JavaScriptを3秒止める</button>
          </div>
        </VeinView>
      )}
    </div>
  )
}

createRoot(document.getElementById('root')).render(<App />)
