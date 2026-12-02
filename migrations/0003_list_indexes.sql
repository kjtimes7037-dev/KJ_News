-- 공개 목록 조회(발행 상태 + 최신순, 분류별)가 행을 덜 읽도록 복합 인덱스를 둔다.
CREATE INDEX idx_articles_status_published ON articles(status, published_at DESC);
CREATE INDEX idx_articles_category_status_published ON articles(category_id, status, published_at DESC);
