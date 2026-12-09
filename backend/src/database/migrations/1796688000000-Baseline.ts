import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Baseline (F0.4): the schema that existed when migrations were introduced.
 *
 * Until now the database was created by TypeORM's `synchronize`, so there was no migration
 * history. This captures that schema exactly (verified identical, column by column, to the
 * production database on 2026-12-08), generated from the entities against an empty database.
 *
 * - Empty database (new environment, CI, staging): creates the whole schema.
 * - Database that already has the schema (production): does nothing, so the first migration
 *   run only records this migration as applied.
 * - Database with only SOME of the tables: refuses to continue. That is a half-built or
 *   damaged database and guessing would hide the problem.
 *
 * Never edit this file after it has run anywhere: add a new migration instead.
 */
const TABLES = [
  'usuarios',
  'sesiones',
  'mensajes',
  'goals',
  'incrustaciones',
  'alertas_crisis',
  'costes_por_proveedor',
  'configuraciones_sistema'
];

const SCHEMA_STATEMENTS: string[] = [
  // create table incrustaciones
  "CREATE TABLE \"incrustaciones\" (\"id\" uuid NOT NULL, \"mensajeId\" uuid NOT NULL, \"vector\" vector(1536) NOT NULL, \"modelo\" character varying(50) NOT NULL, \"criadaEn\" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT \"REL_2642e8c28ed9bd9ec580e329fa\" UNIQUE (\"mensajeId\"), CONSTRAINT \"PK_1891b596b0a0723b03a74ca9eb6\" PRIMARY KEY (\"id\"))",
  // create type mensajes_rol_enum
  "CREATE TYPE \"public\".\"mensajes_rol_enum\" AS ENUM('usuario', 'coach')",
  // create type mensajes_etapa_enum
  "CREATE TYPE \"public\".\"mensajes_etapa_enum\" AS ENUM('GOAL', 'REALITY', 'OPTIONS', 'WILL', 'WRAP_UP', 'REFLECTION', 'ACTION_PLAN')",
  // create table mensajes
  "CREATE TABLE \"mensajes\" (\"id\" uuid NOT NULL, \"sesionId\" uuid NOT NULL, \"rol\" \"public\".\"mensajes_rol_enum\" NOT NULL, \"contenido\" text NOT NULL, \"etapa\" \"public\".\"mensajes_etapa_enum\", \"tokensEntrada\" integer, \"tokensSalida\" integer, \"proveedor\" character varying(20), \"costo\" numeric(10,6), \"criadoEn\" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT \"PK_20c919d08249bb93d84ce01beb4\" PRIMARY KEY (\"id\"))",
  // create type alertas_crisis_nivelriesgo_enum
  "CREATE TYPE \"public\".\"alertas_crisis_nivelriesgo_enum\" AS ENUM('bajo', 'medio', 'alto', 'critico')",
  // create table alertas_crisis
  "CREATE TABLE \"alertas_crisis\" (\"id\" uuid NOT NULL, \"sesionId\" uuid NOT NULL, \"usuarioId\" uuid NOT NULL, \"nivelRiesgo\" \"public\".\"alertas_crisis_nivelriesgo_enum\" NOT NULL, \"indicador\" text NOT NULL, \"notas\" text, \"detectadoEn\" TIMESTAMP NOT NULL DEFAULT now(), \"resueltoEn\" TIMESTAMP, CONSTRAINT \"PK_94a3b7ef8f31a1a5bd751b491e8\" PRIMARY KEY (\"id\"))",
  // create type costes_por_proveedor_proveedor_enum
  "CREATE TYPE \"public\".\"costes_por_proveedor_proveedor_enum\" AS ENUM('claude', 'openai')",
  // create table costes_por_proveedor
  "CREATE TABLE \"costes_por_proveedor\" (\"id\" uuid NOT NULL, \"sesionId\" uuid NOT NULL, \"proveedor\" \"public\".\"costes_por_proveedor_proveedor_enum\" NOT NULL, \"costeTotalUSD\" numeric(12,6) NOT NULL, \"tokensEntrada\" integer NOT NULL, \"tokensSalida\" integer NOT NULL, \"criadoEn\" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT \"PK_f477a0871074dd5fabc915d9b31\" PRIMARY KEY (\"id\"))",
  // create type sesiones_etapaactual_enum
  "CREATE TYPE \"public\".\"sesiones_etapaactual_enum\" AS ENUM('GOAL', 'REALITY', 'OPTIONS', 'WILL', 'WRAP_UP', 'REFLECTION', 'ACTION_PLAN')",
  // create type sesiones_status_enum
  "CREATE TYPE \"public\".\"sesiones_status_enum\" AS ENUM('ACTIVE', 'PAUSED', 'CLOSED')",
  // create table sesiones
  "CREATE TABLE \"sesiones\" (\"id\" uuid NOT NULL, \"usuarioId\" uuid NOT NULL, \"goalId\" uuid, \"etapaActual\" \"public\".\"sesiones_etapaactual_enum\" NOT NULL DEFAULT 'GOAL', \"objetivo\" text, \"realidad\" text, \"opciones\" text, \"voluntad\" text, \"resumen\" text, \"reflexion\" text, \"planAccion\" text, \"criadaEn\" TIMESTAMP NOT NULL DEFAULT now(), \"actualizadaEn\" TIMESTAMP NOT NULL DEFAULT now(), \"finalizadaEn\" TIMESTAMP, \"status\" \"public\".\"sesiones_status_enum\" NOT NULL DEFAULT 'ACTIVE', \"expiresAt\" TIMESTAMP NOT NULL DEFAULT NOW() + interval '45 minutes', \"pausedAt\" TIMESTAMP, \"pausedDuration\" integer NOT NULL DEFAULT '0', \"warningShownAt\" TIMESTAMP, \"deviceId\" character varying(255), CONSTRAINT \"PK_e4237ef09f1dc217c1660f23253\" PRIMARY KEY (\"id\"))",
  // create table goals
  "CREATE TABLE \"goals\" (\"id\" uuid NOT NULL, \"usuarioId\" uuid NOT NULL, \"description\" character varying NOT NULL, \"goal\" character varying NOT NULL, \"reality\" text NOT NULL, \"options\" text NOT NULL, \"will\" text NOT NULL, \"status\" character varying NOT NULL DEFAULT 'not_started', \"criadoEn\" TIMESTAMP NOT NULL DEFAULT now(), \"actualizadoEn\" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT \"PK_26e17b251afab35580dff769223\" PRIMARY KEY (\"id\"))",
  // create table usuarios
  "CREATE TABLE \"usuarios\" (\"id\" uuid NOT NULL, \"nombre\" character varying NOT NULL, \"email\" character varying NOT NULL, \"passwordHash\" character varying NOT NULL, \"telefonoCoach\" character varying, \"avatar\" character varying, \"idioma\" character varying(2) NOT NULL DEFAULT 'es', \"tema\" character varying(10) NOT NULL DEFAULT 'light', \"edad\" integer, \"genero\" character varying(20), \"ocupacion\" character varying(100), \"estiloCoaching\" character varying(50), \"activo\" boolean NOT NULL DEFAULT true, \"twoFactorEnabled\" boolean NOT NULL DEFAULT false, \"twoFactorSecret\" character varying, \"criadoEn\" TIMESTAMP NOT NULL DEFAULT now(), \"actualizadoEn\" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT \"UQ_446adfc18b35418aac32ae0b7b5\" UNIQUE (\"email\"), CONSTRAINT \"PK_d7281c63c176e152e4c531594a8\" PRIMARY KEY (\"id\"))",
  // create type configuraciones_sistema_tipovalor_enum
  "CREATE TYPE \"public\".\"configuraciones_sistema_tipovalor_enum\" AS ENUM('string', 'number', 'boolean', 'json')",
  // create table configuraciones_sistema
  "CREATE TABLE \"configuraciones_sistema\" (\"id\" uuid NOT NULL, \"clave\" character varying NOT NULL, \"valor\" text NOT NULL, \"tipoValor\" \"public\".\"configuraciones_sistema_tipovalor_enum\" NOT NULL, \"descripcion\" text, \"criadaEn\" TIMESTAMP NOT NULL DEFAULT now(), \"actualizadaEn\" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT \"UQ_ffcb466ee6c9b2591b9dc6b7f3b\" UNIQUE (\"clave\"), CONSTRAINT \"PK_525270e38851bf0ce7434f9cfd7\" PRIMARY KEY (\"id\"))",
  // alter table incrustaciones
  "ALTER TABLE \"incrustaciones\" ADD CONSTRAINT \"FK_2642e8c28ed9bd9ec580e329fa9\" FOREIGN KEY (\"mensajeId\") REFERENCES \"mensajes\"(\"id\") ON DELETE NO ACTION ON UPDATE NO ACTION",
  // alter table mensajes
  "ALTER TABLE \"mensajes\" ADD CONSTRAINT \"FK_200ceb92b8dd2674bec7ecbf0c4\" FOREIGN KEY (\"sesionId\") REFERENCES \"sesiones\"(\"id\") ON DELETE NO ACTION ON UPDATE NO ACTION",
  // alter table alertas_crisis
  "ALTER TABLE \"alertas_crisis\" ADD CONSTRAINT \"FK_ec9cfcd1dc8c6112c7141872de6\" FOREIGN KEY (\"usuarioId\") REFERENCES \"usuarios\"(\"id\") ON DELETE NO ACTION ON UPDATE NO ACTION",
  // alter table alertas_crisis
  "ALTER TABLE \"alertas_crisis\" ADD CONSTRAINT \"FK_edbc4bf53347e32c4ef449d5b92\" FOREIGN KEY (\"sesionId\") REFERENCES \"sesiones\"(\"id\") ON DELETE NO ACTION ON UPDATE NO ACTION",
  // alter table costes_por_proveedor
  "ALTER TABLE \"costes_por_proveedor\" ADD CONSTRAINT \"FK_0b73ea139ba1993e44d175c431e\" FOREIGN KEY (\"sesionId\") REFERENCES \"sesiones\"(\"id\") ON DELETE NO ACTION ON UPDATE NO ACTION",
  // alter table sesiones
  "ALTER TABLE \"sesiones\" ADD CONSTRAINT \"FK_1e2e12e2ffd791298d701f2ae55\" FOREIGN KEY (\"usuarioId\") REFERENCES \"usuarios\"(\"id\") ON DELETE NO ACTION ON UPDATE NO ACTION",
  // alter table goals
  "ALTER TABLE \"goals\" ADD CONSTRAINT \"FK_eb22422b9fceb0f992f1bf339ae\" FOREIGN KEY (\"usuarioId\") REFERENCES \"usuarios\"(\"id\") ON DELETE NO ACTION ON UPDATE NO ACTION",
];

export class Baseline1796688000000 implements MigrationInterface {
  name = 'Baseline1796688000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const present: string[] = [];
    for (const table of TABLES) {
      if (await queryRunner.hasTable(table)) present.push(table);
    }

    if (present.length === TABLES.length) {
      return; // Already built (production): nothing to create.
    }
    if (present.length > 0) {
      const missing = TABLES.filter(table => !present.includes(table));
      throw new Error(
        'Baseline migration refused to run: the database has only part of the schema ' +
          `(present: ${present.join(', ')}; missing: ${missing.join(', ')}). ` +
          'Restore it from a backup or fix it by hand; this migration will not guess.'
      );
    }

    // Needed by incrustaciones.vector. Checked first so a user without CREATE EXTENSION
    // rights still works when the extension is already installed (as on Neon).
    const [{ installed }] = await queryRunner.query(
      "SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector') AS installed"
    );
    if (!installed) {
      await queryRunner.query('CREATE EXTENSION IF NOT EXISTS vector');
    }

    for (const statement of SCHEMA_STATEMENTS) {
      await queryRunner.query(statement);
    }
  }

  public async down(): Promise<void> {
    throw new Error('The baseline cannot be reverted: it would drop every table. Restore from a backup instead.');
  }
}
