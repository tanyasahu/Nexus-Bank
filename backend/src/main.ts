import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import { AppModule } from './app.module';
import { corsOptions } from './cors.config';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.use(cookieParser()); 
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,//remove extra fields in payload other than in dto 
      forbidNonWhitelisted: true,// return bad request if extra fields than dto
      transform: true,
    }),
  );
  app.enableCors(corsOptions());
  const port = process.env.PORT ? Number(process.env.PORT) : 3001;
  await app.listen(port);
  // eslint-disable-next-line no-console
  console.log(`NEXUS BANK backend (Module 01) listening on port ${port}`);
}
bootstrap();
