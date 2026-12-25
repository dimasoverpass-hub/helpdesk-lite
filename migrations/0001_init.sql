CREATE TABLE IF NOT EXISTS tickets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL CHECK(length(name) BETWEEN 2 AND 100),
  email TEXT NOT NULL,
  subject TEXT NOT NULL CHECK(length(subject) BETWEEN 3 AND 180),
  message TEXT NOT NULL CHECK(length(message) BETWEEN 10 AND 5000),
  status TEXT NOT NULL DEFAULT 'Новое' CHECK(status IN ('Новое','В работе','Решено')),
  priority TEXT NOT NULL DEFAULT 'Средний' CHECK(priority IN ('Низкий','Средний','Высокий')),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tickets_status ON tickets(status);
CREATE INDEX IF NOT EXISTS idx_tickets_created_at ON tickets(created_at);
CREATE INDEX IF NOT EXISTS idx_tickets_email ON tickets(email);

INSERT INTO tickets (name,email,subject,message,status,priority,created_at) VALUES
('Алексей Смирнов','alex.demo@example.com','Не получается войти в аккаунт','После ввода пароля страница возвращает меня на форму входа. Пробовал другой браузер — проблема сохраняется.','Новое','Высокий',datetime('now','-2 hours')),
('Мария Орлова','maria.demo@example.com','Вопрос по настройке профиля','Подскажите, где можно изменить отображаемое имя и аватар профиля?','В работе','Низкий',datetime('now','-9 hours')),
('Илья Волков','ilya.demo@example.com','Ошибка при сохранении изменений','При нажатии на кнопку сохранения появляется сообщение об ошибке. Изменения не применяются.','Новое','Средний',datetime('now','-16 hours')),
('Екатерина Белова','ekaterina.demo@example.com','Не приходит письмо подтверждения','Запросила письмо подтверждения несколько раз, но оно не появляется даже в папке спама.','Решено','Средний',datetime('now','-23 hours')),
('Дмитрий Фомин','dmitry.demo@example.com','Медленно загружается страница','Главная страница иногда загружается дольше обычного. Особенно заметно на мобильном интернете.','В работе','Высокий',datetime('now','-30 hours')),
('Анна Морозова','anna.demo@example.com','Как удалить старую заявку?','Создала обращение по ошибке. Можно ли удалить его из списка?','Новое','Низкий',datetime('now','-37 hours')),
('Павел Крылов','pavel.demo@example.com','Некорректное отображение на телефоне','На небольшом экране часть кнопок выходит за границы карточки.','Решено','Средний',datetime('now','-44 hours')),
('Ольга Сергеева','olga.demo@example.com','Не отображается история действий','В личном кабинете пустой блок истории, хотя ранее там были записи.','В работе','Средний',datetime('now','-51 hours')),
('Максим Егоров','max.demo@example.com','Ошибка загрузки файла','При загрузке тестового документа появляется уведомление о неудачной операции.','Новое','Высокий',datetime('now','-58 hours')),
('София Никитина','sofia.demo@example.com','Уточнение по тарифу','Где посмотреть подробное описание доступных возможностей тарифа?','Решено','Низкий',datetime('now','-65 hours')),
('Никита Павлов','nikita.demo@example.com','Сброс настроек уведомлений','После обновления страницы настройки уведомлений возвращаются к значениям по умолчанию.','Новое','Средний',datetime('now','-72 hours')),
('Дарья Козлова','daria.demo@example.com','Благодарность за помощь','Проблема с отображением данных решилась после обновления страницы. Спасибо!','Решено','Низкий',datetime('now','-79 hours'));
