package server

import (
	"sync"
	"time"
)

const (
	maxFails   = 10
	failWindow = 15 * time.Minute
)

// limiter is a sliding-window failed-attempt limiter.
type limiter struct {
	mu     sync.Mutex
	fails  map[string][]time.Time
	max    int
	window time.Duration
	now    func() time.Time
}

func newLimiter(max int, window time.Duration) *limiter {
	return &limiter{fails: map[string][]time.Time{}, max: max, window: window, now: time.Now}
}

func (l *limiter) take(key string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	cur := l.prune(key)
	if len(cur) >= l.max {
		return false
	}
	l.fails[key] = append(cur, l.now())
	return true
}

func (l *limiter) release(key string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if cur := l.prune(key); len(cur) > 0 {
		cur = cur[:len(cur)-1]
		if len(cur) == 0 {
			delete(l.fails, key)
		} else {
			l.fails[key] = cur
		}
	}
}

func (l *limiter) prune(key string) []time.Time {
	keep := l.fails[key][:0]
	for _, t := range l.fails[key] {
		if l.now().Sub(t) < l.window {
			keep = append(keep, t)
		}
	}
	if len(keep) == 0 {
		delete(l.fails, key)
		return nil
	}
	l.fails[key] = keep
	return keep
}
