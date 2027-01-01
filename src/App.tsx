import { useEffect, useRef, useState } from 'react'
import './App.css'
import type { DictionaryWord } from './types/dictionary'

type DictionaryManifest = {
  totalWords: number
  files: { file: string; count: number }[]
}

type InfoPanel = 'how-to-play' | 'contacts' | null

const DICTIONARY_BASE_URL =
  'https://raw.githubusercontent.com/DALVN/backword-dictionary/main/public/dictionary-clean'

async function loadDictionaryForRun(): Promise<DictionaryWord[]> {
  const manifestResponse = await fetch(`${DICTIONARY_BASE_URL}/dictionary.json`)

  if (!manifestResponse.ok) {
    throw new Error('Could not load the dictionary manifest.')
  }

  const manifest = (await manifestResponse.json()) as DictionaryManifest

  if (!Array.isArray(manifest.files) || manifest.files.length === 0) {
    throw new Error('The dictionary manifest contains no data files.')
  }

  const difficulties = [1, 2, 3] as const

  const selectedShards = difficulties.map((difficulty) => {
    const files = manifest.files.filter((item) =>
      item.file.startsWith(`d${difficulty}-`)
    )

    if (files.length === 0) {
      throw new Error(`No dictionary data for difficulty ${difficulty}.`)
    }

    const total = files.reduce((sum, item) => sum + item.count, 0)
    let randomPosition = Math.random() * total

    const shard = files.find((file) => {
      randomPosition -= file.count
      return randomPosition < 0
    })

    if (!shard) {
      throw new Error(`Could not select a shard for difficulty ${difficulty}.`)
    }

    return { difficulty, shard }
  })

  const pools = await Promise.all(
    selectedShards.map(async ({ difficulty, shard }) => {
      const response = await fetch(`${DICTIONARY_BASE_URL}/${shard.file}`)

      if (!response.ok) {
        throw new Error(`Could not load dictionary file: ${shard.file}`)
      }

      const words = (await response.json()) as DictionaryWord[]

      if (!Array.isArray(words)) {
        throw new Error(`Invalid dictionary file: ${shard.file}`)
      }

      const matchingWords = words.filter(
        (word) => word.senses?.[0]?.difficulty === difficulty
      )

      const requiredCount = difficulty === 3 ? 2 : 4

      if (matchingWords.length < requiredCount) {
        throw new Error(
          `Not enough difficulty-${difficulty} words in ${shard.file}.`
        )
      }

      return matchingWords
    })
  )

  return pools.flat()
}

function createSeededRandom(seedText: string) {
  let seed = 0

  for (let i = 0; i < seedText.length; i++) {
    seed = Math.imul(31, seed) + seedText.charCodeAt(i)
  }

  return function () {
    seed += 0x6D2B79F5
    let value = seed
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)

    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

function shuffleWords(
  items: DictionaryWord[],
  random: () => number
): DictionaryWord[] {
  const shuffled = [...items]

  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]
  }

  return shuffled
}

function selectRunWords(
  dictionary: DictionaryWord[],
  dateKey: string
): DictionaryWord[] {
  const questionCount = 10
  const random = createSeededRandom(`word-reveal-${dateKey}`)

  const targets = [
    { difficulty: 1, ratio: 0.4 },
    { difficulty: 2, ratio: 0.4 },
    { difficulty: 3, ratio: 0.2 },
  ]

  const quotas = targets.map((target) => {
    const exact = questionCount * target.ratio

    return {
      difficulty: target.difficulty,
      count: Math.floor(exact),
      remainder: exact - Math.floor(exact),
    }
  })

  const remaining =
    questionCount - quotas.reduce((sum, item) => sum + item.count, 0)

  quotas.sort((a, b) => b.remainder - a.remainder)

  for (let i = 0; i < remaining; i++) {
    quotas[i].count++
  }

  const selected: DictionaryWord[] = []

  for (const quota of quotas) {
    const available = shuffleWords(
      dictionary.filter(
        (word) =>
          word.senses[0]?.difficulty === quota.difficulty &&
          !selected.includes(word)
      ),
      random
    )

    selected.push(...available.slice(0, quota.count))
  }

  return shuffleWords(selected, random)
}

function App() {
  const [wordIndex, setWordIndex] = useState(0)
  const [selectedPosition, setSelectedPosition] = useState<number | null>(null)
  const [revealedPositions, setRevealedPositions] = useState<number[]>([])
  const [gameStarted, setGameStarted] = useState(false)
  const [timeLeft, setTimeLeft] = useState(30)
  const [guess, setGuess] = useState('')
  const [feedback, setFeedback] = useState('')
  const [completed, setCompleted] = useState(false)
  const [showNewRunConfirm, setShowNewRunConfirm] = useState(false)
  const [infoPanel, setInfoPanel] = useState<InfoPanel>(null)

  const [runWords, setRunWords] = useState<DictionaryWord[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')

  const currentWord = runWords[wordIndex]
  const currentSense = currentWord?.senses[0]
  const guessInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (gameStarted && timeLeft > 0 && !infoPanel) {
      guessInputRef.current?.focus({ preventScroll: true })
    }
  }, [gameStarted, wordIndex, timeLeft, infoPanel])

  // Countdown continues even while a dialog is visible.
  useEffect(() => {
    if (!gameStarted || timeLeft === 0) return

    const timer = window.setTimeout(() => {
      setTimeLeft((previous) => Math.max(previous - 1, 0))
    }, 1000)

    return () => window.clearTimeout(timer)
  }, [gameStarted, timeLeft])

  // Reveal one random hidden letter at 15 seconds.
  useEffect(() => {
    if (!gameStarted || timeLeft !== 15 || !currentWord) return

    setRevealedPositions((current) => {
      const hidden = currentWord.normalizedAnswer
        .split('')
        .map((_, index) => index)
        .filter((index) => !current.includes(index))

      if (hidden.length === 0) return current

      const randomIndex = Math.floor(Math.random() * hidden.length)
      return [...current, hidden[randomIndex]]
    })
  }, [gameStarted, timeLeft, wordIndex])

  // Allow the Escape key to close information panels.
  useEffect(() => {
    if (!infoPanel) return

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setInfoPanel(null)
      }
    }

    window.addEventListener('keydown', handleKeyDown)

    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [infoPanel])

  function startGame() {
    if (selectedPosition === null) return

    setRevealedPositions([selectedPosition])
    setFeedback('')
    setGameStarted(true)
  }

  async function startNewRun(askBeforeReset = true) {
    if (
      askBeforeReset &&
      gameStarted &&
      timeLeft > 0 &&
      !completed
    ) {
      setShowNewRunConfirm(true)
      return
    }

    setShowNewRunConfirm(false)
    setInfoPanel(null)
    setLoading(true)
    setLoadError('')

    try {
      const dictionaryPool = await loadDictionaryForRun()
      const newRunWords = selectRunWords(
        dictionaryPool,
        Math.random().toString(36)
      )

      if (newRunWords.length !== 10) {
        throw new Error(
          `Not enough words were loaded for a complete run (got ${newRunWords.length} of 10).`
        )
      }

      setRunWords(newRunWords)
      setWordIndex(0)
      setSelectedPosition(null)
      setRevealedPositions([])
      setGameStarted(false)
      setTimeLeft(30)
      setGuess('')
      setFeedback('')
      setCompleted(false)
    } catch (error) {
      setLoadError(
        error instanceof Error ? error.message : 'An unknown loading error occurred.'
      )
    } finally {
      setLoading(false)
    }
  }

  function cancelNewRun() {
    setShowNewRunConfirm(false)
  }

  function confirmNewRun() {
    setShowNewRunConfirm(false)
    void startNewRun(false)
  }

  useEffect(() => {
    void startNewRun(false)
  }, [])

  function checkGuess(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()

    if (!currentSense || !guess.trim() || timeLeft === 0) return

    const normalizedGuess = guess.trim().toUpperCase()

    if (currentSense.acceptedAnswers.includes(normalizedGuess)) {
      if (wordIndex === runWords.length - 1) {
        setCompleted(true)
        setGameStarted(false)
      } else {
        setWordIndex((previous) => previous + 1)
        setSelectedPosition(null)
        setRevealedPositions([])
        setTimeLeft(30)
        setGameStarted(false)
        setFeedback('Correct! Choose a letter for the next word.')
      }

      setGuess('')
    } else {
      setGuess('')
      guessInputRef.current?.focus({ preventScroll: true })
    }
  }

  function renderInfoButtons() {
    return (
      <div className="info-buttons">
        <button
          type="button"
          onClick={() => setInfoPanel('how-to-play')}
        >
          HOW TO PLAY
        </button>

        <button
          type="button"
          onClick={() => setInfoPanel('contacts')}
        >
          CONTACTS
        </button>
      </div>
    )
  }

  function renderInfoDialog() {
    if (!infoPanel) return null

    return (
      <div
        className="confirmation-backdrop"
        role="presentation"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) {
            setInfoPanel(null)
          }
        }}
      >
        <div
          className="confirmation-dialog info-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="info-panel-title"
        >
          {infoPanel === 'how-to-play' ? (
            <>
              <h2 id="info-panel-title">How to Play</h2>

              <p>Welcome to BACKWORD!</p>

              <p>
                Your goal is simple: guess the English word from its definition.
              </p>

              <ol>
                <li>Read the definition carefully.</li>
                <li>Type your answer into the input box.</li>
                <li>You have 30 seconds to guess each word.</li>
                <li>
                  At the 15-second mark, one letter will be revealed to help you.
                </li>
                <li>Complete all 10 words to finish the run.</li>
              </ol>

              <p>
                Think fast, trust your vocabulary, and good luck!
              </p>
            </>
          ) : (
            <>
              <h2 id="info-panel-title">Contacts</h2>

              <p>
                Have questions, feedback, or suggestions? Feel free to reach out!
              </p>

              <p>
                <strong>Email:</strong>{' '}
                <a href="mailto:luanad.c2mdc@gmail.com">
                  luanad.c2mdc@gmail.com
                </a>
              </p>

              <p>
                <strong>Facebook:</strong>{' '}
                <a
                  href="https://web.facebook.com/doan.anh.luan/?locale=vi_VN"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Visit Facebook profile
                </a>
              </p>
            </>
          )}

          <div className="confirmation-actions">
            <button
              type="button"
              onClick={() => setInfoPanel(null)}
            >
              CLOSE
            </button>
          </div>
        </div>
      </div>
    )
  }

  if (loading) {
    return (
      <main className="game">
        {renderInfoButtons()}
        <h1>BACKWORD</h1>
        <p>Loading dictionary...</p>
        {renderInfoDialog()}
      </main>
    )
  }

  if (loadError) {
    return (
      <main className="game">
        {renderInfoButtons()}
        <h1>BACKWORD</h1>
        <p>Dictionary loading failed: {loadError}</p>
        <button onClick={() => void startNewRun(false)}>TRY AGAIN</button>
        {renderInfoDialog()}
      </main>
    )
  }

  if (!currentWord || !currentSense) {
    return (
      <main className="game">
        {renderInfoButtons()}
        <h1>BACKWORD</h1>
        <p>No words are available.</p>
        <button onClick={() => void startNewRun(false)}>TRY AGAIN</button>
        {renderInfoDialog()}
      </main>
    )
  }

  if (completed) {
    return (
      <main className="game">
        {renderInfoButtons()}
        <h1>BACKWORD</h1>
        <h2>Congratulations!</h2>
        <p>You completed all {runWords.length} words.</p>

        <button onClick={() => void startNewRun()}>
          NEW RUN
        </button>

        {renderInfoDialog()}
      </main>
    )
  }

  return (
    <main className="game">
      {renderInfoButtons()}
      <h1>BACKWORD</h1>

      <div className="progress">
        WORD {wordIndex + 1} OF {runWords.length}
      </div>

      {gameStarted && (
        <p className="timer">{timeLeft}</p>
      )}

      <div className="letters">
        {currentWord.normalizedAnswer.split('').map((letter, index) => {
          const isRevealed =
            revealedPositions.includes(index) ||
            (!gameStarted && selectedPosition === index)

          return (
            <button
              type="button"
              className={`letter-box ${isRevealed ? 'revealed' : ''}`}
              key={index}
              onClick={() => {
                if (selectedPosition === null && !gameStarted) {
                  setSelectedPosition(index)
                }
              }}
              disabled={selectedPosition !== null || gameStarted}
            >
              {isRevealed ? letter : ''}
            </button>
          )
        })}
      </div>

      {!gameStarted && (
        <button
          className="start-button"
          disabled={selectedPosition === null}
          onClick={startGame}
        >
          START
        </button>
      )}

      {gameStarted && timeLeft > 0 && (
        <>
          <p className="definition">{currentSense.definition}</p>

          {feedback && <p className="feedback">{feedback}</p>}

          <form onSubmit={checkGuess}>
            <input
              ref={guessInputRef}
              type="text"
              value={guess}
              autoComplete="off"
              onChange={(event) => {
                const lettersOnly = event.target.value
                  .replace(/[^a-zA-Z]/g, '')
                  .toUpperCase()

                setGuess(lettersOnly)

                requestAnimationFrame(() => {
                  const input = guessInputRef.current
                  input?.setSelectionRange(
                    input.value.length,
                    input.value.length
                  )
                })
              }}
              onMouseDown={(event) => {
                event.preventDefault()
                guessInputRef.current?.focus({ preventScroll: true })

                const input = guessInputRef.current
                input?.setSelectionRange(
                  input.value.length,
                  input.value.length
                )
              }}
              onSelect={() => {
                const input = guessInputRef.current

                if (input && input.selectionStart !== input.value.length) {
                  input.setSelectionRange(
                    input.value.length,
                    input.value.length
                  )
                }
              }}
              onKeyDown={(event) => {
                if (
                  event.key === 'ArrowLeft' ||
                  event.key === 'Home' ||
                  event.key === 'Shift' ||
                  ((event.ctrlKey || event.metaKey) &&
                    event.key.toLowerCase() === 'a')
                ) {
                  event.preventDefault()
                }
              }}
              onBlur={() => {
                if (gameStarted && timeLeft > 0 && !infoPanel) {
                  window.setTimeout(() => {
                    if (!infoPanel) {
                      guessInputRef.current?.focus({ preventScroll: true })
                    }
                  }, 0)
                }
              }}
            />

            <button className="start-button" type="submit">
              SUBMIT GUESS
            </button>
          </form>
        </>
      )}

      {gameStarted && timeLeft > 0 && (
        <button onClick={() => void startNewRun()}>
          NEW RUN
        </button>
      )}

      {gameStarted && timeLeft === 0 && (
        <>
          <p className="definition">
            Time's up! The answer was {currentWord.normalizedAnswer}.
            <br />
            You completed {wordIndex} out of {runWords.length} words.
          </p>

          <button onClick={() => void startNewRun()}>
            NEW RUN
          </button>
        </>
      )}

      {showNewRunConfirm && (
        <div
          className="confirmation-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              cancelNewRun()
            }
          }}
        >
          <div
            className="confirmation-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirmation-title"
          >
            <h2 id="confirmation-title">Start a new run?</h2>

            <p>Your current progress will be lost.</p>

            <div className="confirmation-actions">
              <button
                type="button"
                onClick={cancelNewRun}
              >
                CANCEL
              </button>

              <button
                type="button"
                className="start-button"
                onClick={confirmNewRun}
              >
                CONFIRM
              </button>
            </div>
          </div>
        </div>
      )}

      {renderInfoDialog()}
    </main>
  )
}

export default App
